/**
 * POST /api/cloudcart/price/commit
 *
 * Live PATCH one variant's price on CloudCart. Multi-gated, mirroring the
 * description push (push/commit/route.ts):
 *
 *   1. Auth required.
 *   2. Body must contain cloudcart_id, variant_id, new_price_eur.
 *   3. `confirmed: true` required (a stray request can't fire one).
 *   4. Hard plausibility guard: refuse >50% moves vs the live price —
 *      protects against typos and bad matches regardless of the UI.
 *   5. Env flag CLOUDCART_PUSH_ENABLED must be "true" for a live write;
 *      otherwise (or with dry_run:true) it logs a dry_run and stops.
 *   6. Preview-proof: `previous_seen_eur` must equal the CURRENT live price
 *      (re-fetched here) — 428 if missing, 409 if the shop repriced since
 *      the operator looked.
 *
 * Every attempt is written to price_push_log (db/023). Never bulk —
 * one variant per call.
 */
import { NextResponse } from "next/server";
import { getProductWithVariant, patchVariantPrice } from "@/lib/cloudcart";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { isLiveMode } from "@/lib/app-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PriceCommitBody = {
  cloudcart_id?: number;
  variant_id?: number;
  new_price_eur?: number;
  lowest_competitor_eur?: number; // market context for the audit log
  confirmed?: boolean;
  dry_run?: boolean;
  previous_seen_eur?: number; // the live price the operator reviewed
};

const MAX_PRICE_EUR = 10_000; // sanity cap — no bottle in the shop is near this

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  let body: PriceCommitBody;
  try {
    body = (await req.json()) as PriceCommitBody;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const ccId = Number(body.cloudcart_id);
  const variantId = Number(body.variant_id);
  if (!Number.isFinite(ccId) || !Number.isFinite(variantId)) {
    return NextResponse.json(
      { error: "cloudcart_id and variant_id required" },
      { status: 400 },
    );
  }
  const newPriceEur = Number(body.new_price_eur);
  if (!Number.isFinite(newPriceEur) || newPriceEur <= 0 || newPriceEur > MAX_PRICE_EUR) {
    return NextResponse.json(
      { error: `new_price_eur must be in (0, ${MAX_PRICE_EUR}]` },
      { status: 400 },
    );
  }
  const newPriceCents = Math.round(newPriceEur * 100);
  if (body.confirmed !== true) {
    return NextResponse.json(
      { error: "confirmed:true required", hint: "this prevents accidental writes" },
      { status: 400 },
    );
  }

  // Re-fetch the LIVE variant: records previous price for the audit log,
  // and verifies the variant actually belongs to this product (so a mixed-up
  // id can't reprice somebody else's listing).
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

  // Hard plausibility guard: a correction should be a nudge, not a rewrite.
  if (livePriceCents != null) {
    const ratio = newPriceCents / livePriceCents;
    if (ratio < 0.5 || ratio > 1.5) {
      return NextResponse.json(
        {
          error: "implausible_change",
          message: `Отказано: новата цена (${newPriceEur.toFixed(2)} €) се различава с повече от 50% от живата (${(livePriceCents / 100).toFixed(2)} €). Ако е нарочно — коригирай в CloudCart админа.`,
        },
        { status: 422 },
      );
    }
  }

  const previousPriceEur =
    livePriceCents != null ? Number((livePriceCents / 100).toFixed(2)) : null;
  const lowestCompetitorEur = Number.isFinite(Number(body.lowest_competitor_eur))
    ? Number(body.lowest_competitor_eur)
    : null;
  const dryRun = body.dry_run === true;
  const liveEnabled = await isLiveMode();
  const sb = await getSupabaseServerClient();

  const writeLog = async (
    status: "dry_run" | "pushed" | "failed",
    httpStatus: number | null,
    errorMessage: string | null,
  ) =>
    sb.rpc("price_push_log_insert", {
      p_cloudcart_id: ccId,
      p_variant_id: variantId,
      p_status: status,
      p_dry_run: status === "dry_run",
      p_previous_price_eur: previousPriceEur,
      p_pushed_price_eur: newPriceEur,
      p_lowest_competitor_eur: lowestCompetitorEur,
      p_http_status: httpStatus,
      p_error_message: errorMessage,
    });

  // Shared payload for the activity feed (Дневник). The metadata carries what
  // the revert button needs so the feed can offer "Върни" off the event alone.
  const logEvent = (mode: "проба" | "на живо", status: "dry_run" | "pushed" | "failed") =>
    logActivity({
      action: "price.push",
      entityType: "product",
      entityId: ccId,
      summary: "Корекция на цена",
      before: previousPriceEur != null ? `${previousPriceEur.toFixed(2)} €` : null,
      after: `${newPriceEur.toFixed(2)} €`,
      mode,
      status,
      metadata: {
        cloudcart_id: ccId,
        variant_id: variantId,
        previous_price_eur: previousPriceEur,
        pushed_price_eur: newPriceEur,
      },
    });

  if (dryRun || !liveEnabled) {
    const { data: logId, error: logErr } = await writeLog(
      "dry_run",
      null,
      liveEnabled ? null : "тренировъчен режим (live_mode off)",
    );
    if (logErr) console.error("price commit (dry-run) log insert failed:", logErr.message);
    await logEvent("проба", "dry_run");
    return NextResponse.json({
      ok: true,
      dry_run: true,
      reason: dryRun ? "requested" : "push disabled by env",
      previous_price_eur: previousPriceEur,
      pushed_price_eur: newPriceEur,
      log_id: logId,
      log_write_error: logErr?.message ?? null,
    });
  }

  // Preview-proof: live write requires approval against the CURRENT live price.
  const previousSeen = Number(body.previous_seen_eur);
  if (!Number.isFinite(previousSeen)) {
    return NextResponse.json(
      { error: "preview_required", message: "Презареди прегледа преди прилагане." },
      { status: 428 },
    );
  }
  if (livePriceCents == null || Math.round(previousSeen * 100) !== livePriceCents) {
    return NextResponse.json(
      {
        error: "shop_changed",
        message:
          "Цената в магазина се е променила, откакто я прегледа. Презареди, виж новото състояние и одобри отново.",
      },
      { status: 409 },
    );
  }

  // Live PATCH path.
  let httpStatus = 0;
  let errorMessage: string | null = null;
  try {
    const res = await patchVariantPrice(variantId, newPriceCents);
    httpStatus = res.status;
    if (res.status < 200 || res.status >= 300) {
      errorMessage = `CloudCart ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`;
    }
  } catch (e) {
    errorMessage = (e as Error).message.slice(0, 300);
  }

  const ok = errorMessage == null;
  const { data: logId, error: logErr } = await writeLog(
    ok ? "pushed" : "failed",
    httpStatus,
    errorMessage,
  );
  await logEvent("на живо", ok ? "pushed" : "failed");

  // PATCH succeeded but audit log failed — worse than a failed PATCH.
  // Surface it loudly instead of returning 200 (same posture as push/commit).
  if (ok && logErr) {
    console.error("price PATCH succeeded but audit log failed:", logErr.message);
    return NextResponse.json(
      {
        ok: false,
        pushed_but_log_failed: true,
        http_status: httpStatus,
        previous_price_eur: previousPriceEur,
        pushed_price_eur: newPriceEur,
        error: `PATCH OK (HTTP ${httpStatus}) but audit log failed: ${logErr.message}. Провери живата цена в магазина и db/023.`,
      },
      { status: 500 },
    );
  }

  return NextResponse.json(
    {
      ok,
      dry_run: false,
      http_status: httpStatus,
      previous_price_eur: previousPriceEur,
      pushed_price_eur: newPriceEur,
      error: errorMessage,
      log_id: logId,
    },
    { status: ok ? 200 : 502 },
  );
}
