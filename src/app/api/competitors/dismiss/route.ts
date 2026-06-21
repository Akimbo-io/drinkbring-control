/**
 * POST /api/competitors/dismiss
 *
 * Persist a "Отхвърли" on a price suggestion: hides the (product, shop) pair
 * from the suggestion engine so a bad match stops resurfacing every day.
 *
 *   { product_id, shop_id, reason }        → dismiss (upsert on the pair)
 *   { product_id, shop_id, restore: true } → undo ("Върни")
 *
 * Auth required. Writes go through the SECURITY DEFINER RPCs from db/030
 * (shape-controlled, stamped with auth.uid()) — same posture as the
 * price_push_log writer (db/023). Nothing here touches CloudCart.
 *
 * Defensive: while db/030 is not applied yet, the RPCs/table don't exist —
 * return 503 with a calm notice instead of a raw Postgres error.
 */
import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type DismissBody = {
  product_id?: number;
  shop_id?: string;
  reason?: string;
  restore?: boolean;
  /**
   * "wrong_match" (db/034) is a real match rejection: scrub the pair from the
   * whole comparison and clear the bad link so the matcher stops re-linking it.
   * Anything else (or absent) is a plain skip (db/030).
   */
  kind?: "skip" | "wrong_match";
};

const PENDING_MIGRATION = "Функцията очаква активиране от техническия екип.";
const MAX_REASON_LENGTH = 300;

/** db/030 not applied: missing relation (42P01/PGRST205) or function (42883/PGRST202). */
function isMissingMigration(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (["PGRST202", "PGRST205", "42P01", "42883"].includes(err.code ?? "")) return true;
  const msg = (err.message ?? "").toLowerCase();
  return msg.includes("does not exist") || msg.includes("schema cache");
}

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();

  let body: DismissBody;
  try {
    body = (await req.json()) as DismissBody;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const productId = Number(body.product_id);
  const shopId = typeof body.shop_id === "string" ? body.shop_id.trim() : "";
  if (!Number.isFinite(productId) || productId <= 0 || shopId === "") {
    return NextResponse.json(
      { error: "Липсва продукт или магазин за това предложение." },
      { status: 400 },
    );
  }

  const sb = await getSupabaseServerClient();

  if (body.restore === true) {
    const { data, error } = await sb.rpc("price_suggestion_restore", {
      p_product_id: productId,
      p_shop_id: shopId,
    });
    if (error) {
      if (isMissingMigration(error)) {
        return NextResponse.json({ error: PENDING_MIGRATION }, { status: 503 });
      }
      console.error("price suggestion restore failed:", error.message);
      return NextResponse.json(
        { error: "Връщането не успя. Опитай отново." },
        { status: 500 },
      );
    }
    await logActivity({
      action: "price.restore",
      entityType: "suggestion",
      entityId: `${productId}:${shopId}`,
      summary: "Върнато ценово предложение",
      status: "restored",
      metadata: { product_id: productId, shop_id: shopId },
    });
    return NextResponse.json({ ok: true, restored: data === true });
  }

  const reason =
    typeof body.reason === "string"
      ? body.reason.trim().slice(0, MAX_REASON_LENGTH)
      : null;

  // A wrong-match rejection (db/034) goes through its own RPC, which also clears
  // the bad link on competitor_products_raw. A plain skip (db/030) only hides
  // the pair from the suggestion engine.
  const isWrongMatch = body.kind === "wrong_match";
  const rpcName = isWrongMatch
    ? "competitor_match_reject"
    : "price_suggestion_dismiss";

  const { data, error } = await sb.rpc(rpcName, {
    p_product_id: productId,
    p_shop_id: shopId,
    p_reason: reason,
  });
  if (error) {
    if (isMissingMigration(error)) {
      return NextResponse.json({ error: PENDING_MIGRATION }, { status: 503 });
    }
    // FK violation — the product or shop id doesn't exist in our data.
    if (error.code === "23503") {
      return NextResponse.json(
        { error: "Продуктът или магазинът не е намерен." },
        { status: 400 },
      );
    }
    console.error(`${rpcName} failed:`, error.message);
    return NextResponse.json(
      { error: "Скриването не успя. Опитай отново." },
      { status: 500 },
    );
  }
  await logActivity({
    action: isWrongMatch ? "price.reject_match" : "price.dismiss",
    entityType: "suggestion",
    entityId: `${productId}:${shopId}`,
    summary: isWrongMatch
      ? reason
        ? `Маркирано като грешно съвпадение: ${reason}`
        : "Маркирано като грешно съвпадение"
      : reason
        ? `Скрито предложение: ${reason}`
        : "Скрито ценово предложение",
    status: isWrongMatch ? "rejected" : "dismissed",
    metadata: { product_id: productId, shop_id: shopId, reason, kind: isWrongMatch ? "wrong_match" : "skip" },
  });
  return NextResponse.json({ ok: true, id: data, kind: isWrongMatch ? "wrong_match" : "skip" });
}
