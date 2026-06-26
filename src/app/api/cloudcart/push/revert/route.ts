/**
 * POST /api/cloudcart/push/revert
 *
 * Re-PATCH the product back to whatever the shop had BEFORE our most recent
 * successful push. Reads the previous_text from products_push_log.
 *
 * Same gating as commit: env flag + confirmed:true.
 *
 * The revert itself is a PATCH, so it counts as a write and is also logged
 * (status='reverted').
 */
import { NextResponse } from "next/server";
import { patchProductDescription } from "@/lib/cloudcart";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { isLiveMode } from "@/lib/app-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RevertBody = {
  cloudcart_id?: number;
  confirmed?: boolean;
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

  const liveEnabled = await isLiveMode();
  if (!liveEnabled) {
    return NextResponse.json(
      { error: "Таблото е в тренировъчен режим — връщането не променя магазина" },
      { status: 403 },
    );
  }

  const sb = await getSupabaseServerClient();
  // Find the most recent successful push for this product.
  const { data: last, error } = await sb
    .from("products_push_log")
    .select("id, previous_text")
    .eq("cloudcart_id", ccId)
    .eq("status", "pushed")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !last) {
    return NextResponse.json(
      { error: "no pushed entry to revert", details: error?.message },
      { status: 404 },
    );
  }
  const restoreText = last.previous_text ?? "";

  let httpStatus = 0;
  let errorMessage: string | null = null;
  try {
    const res = await patchProductDescription(ccId, restoreText);
    httpStatus = res.status;
    if (res.status < 200 || res.status >= 300) {
      errorMessage = `CloudCart ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`;
    }
  } catch (e) {
    errorMessage = (e as Error).message.slice(0, 300);
  }

  const ok = errorMessage == null;
  const { data: logId, error: logErr } = await sb.rpc(
    "products_push_log_insert",
    {
      p_cloudcart_id: ccId,
      p_status: ok ? "reverted" : "failed",
      p_dry_run: false,
      p_previous_text: null, // not meaningful for a revert
      p_pushed_text: restoreText,
      p_http_status: httpStatus,
      p_error_message: errorMessage,
    },
  );

  if (ok && logErr) {
    console.error("revert succeeded but audit log failed:", logErr.message);
    return NextResponse.json(
      {
        ok: false,
        reverted_but_log_failed: true,
        http_status: httpStatus,
        error: `Revert PATCH OK (HTTP ${httpStatus}) but audit log failed: ${logErr.message}. Re-sync to confirm shop state.`,
      },
      { status: 500 },
    );
  }

  let markWarn: string | null = null;
  if (ok) {
    const { error: markErr } = await sb.rpc("products_mark_reverted", {
      p_cloudcart_id: ccId,
    });
    if (markErr) {
      console.error("products_mark_reverted failed:", markErr.message);
      markWarn = `Reverted on shop and logged, but cloudcart_pushed_at not cleared (${markErr.message}). Re-sync to refresh the pending list.`;
    }
  }

  if (ok) {
    await logActivity({
      action: "description.revert",
      entityType: "product",
      entityId: ccId,
      mode: "на живо",
      status: "reverted",
      after: restoreText.slice(0, 140),
    });
  }

  return NextResponse.json(
    {
      ok,
      reverted_to_log_id: last.id,
      http_status: httpStatus,
      error: errorMessage,
      warning: markWarn,
      log_id: logId,
    },
    { status: ok ? 200 : 502 },
  );
}
