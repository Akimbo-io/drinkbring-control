/**
 * POST /api/cloudcart/price/revert
 *
 * Re-PATCH one variant's price back to whatever the shop had BEFORE our most
 * recent live price push. Reads previous_price_eur from price_push_log —
 * the price mirror of push/revert (description revert).
 *
 * Same multi-gate posture as price/commit:
 *   1. Auth required.
 *   2. `confirmed: true` required.
 *   3. Env flag CLOUDCART_PUSH_ENABLED must be "true" for a live write;
 *      otherwise (or with dry_run:true) it logs a dry_run row and stops —
 *      consistent with training mode everywhere else.
 *   4. The live path re-fetches the variant to verify it still belongs to
 *      this product and to record the true current price in the log.
 *
 * The revert itself is a PATCH, so it counts as a write and is also logged
 * (status='reverted'). Never bulk — one variant per call.
 */
import { NextResponse } from "next/server";
import { getProductWithVariant, patchVariantPrice } from "@/lib/cloudcart";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { isLiveMode } from "@/lib/app-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RevertBody = {
  cloudcart_id?: number;
  variant_id?: number;
  confirmed?: boolean;
  dry_run?: boolean;
};

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  let body: RevertBody;
  try {
    body = (await req.json()) as RevertBody;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const ccId = Number(body.cloudcart_id);
  if (!Number.isFinite(ccId)) {
    return NextResponse.json({ error: "cloudcart_id required" }, { status: 400 });
  }
  if (body.confirmed !== true) {
    return NextResponse.json(
      { error: "confirmed:true required to revert" },
      { status: 400 },
    );
  }

  const sb = await getSupabaseServerClient();
  // The newest LIVE row for this product decides what (if anything) can be
  // reverted: a "reverted" row on top means the last push was already undone.
  const { data: last, error } = await sb
    .from("price_push_log")
    .select("id, variant_id, status, previous_price_eur, pushed_price_eur")
    .eq("cloudcart_id", ccId)
    .eq("dry_run", false)
    .in("status", ["pushed", "reverted"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !last) {
    return NextResponse.json(
      {
        error: "no pushed price entry to revert",
        message: "Няма приложена промяна на цената, която да бъде върната.",
        details: error?.message,
      },
      { status: 404 },
    );
  }
  if (last.status === "reverted") {
    return NextResponse.json(
      {
        error: "already_reverted",
        message: "Тази цена вече е върната към предишната стойност.",
      },
      { status: 409 },
    );
  }
  const restoreEur = Number(last.previous_price_eur);
  if (!Number.isFinite(restoreEur) || restoreEur <= 0) {
    return NextResponse.json(
      {
        error: "no previous price recorded",
        message:
          "В дневника няма записана предишна цена — коригирай ръчно в CloudCart админа.",
      },
      { status: 409 },
    );
  }
  const restoreCents = Math.round(restoreEur * 100);
  const variantId = Number(body.variant_id ?? last.variant_id);
  if (!Number.isFinite(variantId)) {
    return NextResponse.json({ error: "variant_id required" }, { status: 400 });
  }
  if (body.variant_id != null && Number(body.variant_id) !== Number(last.variant_id)) {
    return NextResponse.json(
      { error: `variant ${body.variant_id} does not match the logged push (${last.variant_id})` },
      { status: 400 },
    );
  }

  const dryRun = body.dry_run === true;
  const liveEnabled = await isLiveMode();

  const writeLog = async (
    status: "dry_run" | "reverted" | "failed",
    previousEur: number | null,
    httpStatus: number | null,
    errorMessage: string | null,
  ) =>
    sb.rpc("price_push_log_insert", {
      p_cloudcart_id: ccId,
      p_variant_id: variantId,
      p_status: status,
      p_dry_run: status === "dry_run",
      p_previous_price_eur: previousEur,
      p_pushed_price_eur: restoreEur,
      p_lowest_competitor_eur: null,
      p_http_status: httpStatus,
      p_error_message: errorMessage,
    });

  const logEvent = (mode: "проба" | "на живо", status: "dry_run" | "reverted" | "failed") =>
    logActivity({
      action: "price.revert",
      entityType: "product",
      entityId: ccId,
      summary: "Връщане на предишна цена",
      after: `${restoreEur.toFixed(2)} €`,
      mode,
      status,
      metadata: { cloudcart_id: ccId, variant_id: variantId, restored_price_eur: restoreEur },
    });

  // Training mode (or explicit dry run): record the would-be revert, touch nothing.
  if (dryRun || !liveEnabled) {
    const { data: logId, error: logErr } = await writeLog(
      "dry_run",
      last.pushed_price_eur != null ? Number(last.pushed_price_eur) : null,
      null,
      liveEnabled ? "revert dry run requested" : "тренировъчен режим (live_mode off) — revert simulated",
    );
    if (logErr) console.error("price revert (dry-run) log insert failed:", logErr.message);
    await logEvent("проба", "dry_run");
    return NextResponse.json({
      ok: true,
      dry_run: true,
      reason: dryRun ? "requested" : "push disabled by env",
      restored_price_eur: restoreEur,
      log_id: logId,
      log_write_error: logErr?.message ?? null,
    });
  }

  // Live path. Re-fetch the variant: verifies it still belongs to this
  // product (a mixed-up id can't reprice somebody else's listing) and gives
  // the audit log the true current price.
  let livePriceCents: number | null = null;
  try {
    const { variants } = await getProductWithVariant(ccId);
    const v = variants.find((x) => Number(x.id) === variantId);
    if (!v) {
      return NextResponse.json(
        { error: `variant ${variantId} does not belong to product ${ccId}` },
        { status: 400 },
      );
    }
    livePriceCents = v.attributes.price ?? null;
  } catch (e) {
    return NextResponse.json(
      { error: `couldn't fetch current state: ${(e as Error).message}` },
      { status: 502 },
    );
  }
  const previousForLog =
    livePriceCents != null
      ? Number((livePriceCents / 100).toFixed(2))
      : last.pushed_price_eur != null
        ? Number(last.pushed_price_eur)
        : null;

  let httpStatus = 0;
  let errorMessage: string | null = null;
  try {
    const res = await patchVariantPrice(variantId, restoreCents);
    httpStatus = res.status;
    if (res.status < 200 || res.status >= 300) {
      errorMessage = `CloudCart ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`;
    }
  } catch (e) {
    errorMessage = (e as Error).message.slice(0, 300);
  }

  const ok = errorMessage == null;
  const { data: logId, error: logErr } = await writeLog(
    ok ? "reverted" : "failed",
    previousForLog,
    httpStatus,
    errorMessage,
  );
  await logEvent("на живо", ok ? "reverted" : "failed");

  // PATCH succeeded but audit log failed — worse than a failed PATCH.
  // Surface it loudly instead of returning 200 (same posture as push/revert).
  if (ok && logErr) {
    console.error("price revert succeeded but audit log failed:", logErr.message);
    return NextResponse.json(
      {
        ok: false,
        reverted_but_log_failed: true,
        http_status: httpStatus,
        restored_price_eur: restoreEur,
        error: `Revert PATCH OK (HTTP ${httpStatus}) but audit log failed: ${logErr.message}. Re-sync to confirm shop state.`,
      },
      { status: 500 },
    );
  }

  return NextResponse.json(
    {
      ok,
      dry_run: false,
      reverted_log_id: last.id,
      http_status: httpStatus,
      restored_price_eur: restoreEur,
      error: errorMessage,
      message: ok
        ? null
        : "Връщането не успя — магазинът не прие промяната. Опитай отново или коригирай ръчно в CloudCart.",
      log_id: logId,
    },
    { status: ok ? 200 : 502 },
  );
}
