/**
 * POST /api/cloudcart/price/preview
 *
 * Read-only. Pulls the LIVE current variant price from CloudCart for one
 * product (NOT the Supabase cached copy — the shop may have repriced since
 * the nightly sync). The approval modal renders this as the source of truth
 * and sends it back as `previous_seen_eur` (preview-proof) on commit.
 *
 * NEVER does a PATCH. Safe to call any number of times.
 */
import { NextResponse } from "next/server";
import { getProductWithVariant } from "@/lib/cloudcart";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getAuthUser, unauthorized } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  let body: { cloudcart_id?: number };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const ccId = Number(body.cloudcart_id);
  if (!Number.isFinite(ccId)) {
    return NextResponse.json({ error: "cloudcart_id required" }, { status: 400 });
  }

  // 1. Supabase: our cached product row for display context.
  const sb = await getSupabaseServerClient();
  const { data: row, error } = await sb
    .from("products")
    .select("name, price, url, sku")
    .eq("cloudcart_id", ccId)
    .maybeSingle();
  if (error || !row) {
    return NextResponse.json(
      { error: error?.message ?? "product not found" },
      { status: 404 },
    );
  }

  // 2. CloudCart: the LIVE variant (price source of truth).
  let variantId: string | null = null;
  let livePriceEur: number | null = null;
  let liveQuantity: number | null = null;
  let liveError: string | null = null;
  try {
    const { variants } = await getProductWithVariant(ccId);
    if (variants.length === 0) {
      return NextResponse.json(
        { error: "продуктът няма вариант в CloudCart — провери в админа" },
        { status: 409 },
      );
    }
    if (variants.length > 1) {
      // DrinkBring products are single-variant; refuse rather than guess.
      return NextResponse.json(
        {
          error: `продуктът има ${variants.length} варианта — коригирай цената ръчно в CloudCart админа`,
        },
        { status: 409 },
      );
    }
    const v = variants[0];
    variantId = v.id;
    livePriceEur =
      v.attributes.price != null
        ? Number((v.attributes.price / 100).toFixed(2))
        : null;
    liveQuantity = v.attributes.quantity ?? null;
  } catch (e) {
    liveError = (e as Error).message;
  }

  return NextResponse.json({
    cloudcart_id: ccId,
    variant_id: variantId,
    name: row.name,
    url: row.url,
    sku: row.sku,
    our_db_price_eur: row.price,
    live_price_eur: livePriceEur,
    live_quantity: liveQuantity,
    live_error: liveError,
  });
}
