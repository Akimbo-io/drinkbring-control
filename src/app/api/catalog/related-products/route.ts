/**
 * GET /api/catalog/related-products
 *
 * Two modes for the review panel's „Свързани продукти" section:
 *
 *   ?brand=&name=&category=   → the same-brand siblings that will be linked as
 *                               CloudCart "related products" when this row is
 *                               created. Calls the SAME getBrandSiblings() the
 *                               create path uses, so the preview cannot drift
 *                               from what actually ships.
 *   ?q=                       → name search over the mirror, for adding a
 *                               product the brand group missed.
 *
 * Read-only either way.
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { getBrandSiblings, searchProductsByName } from "@/lib/products";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!(await getAuthUser())) return unauthorized();

  const url = new URL(req.url);
  const q = url.searchParams.get("q");

  if (q != null) {
    return NextResponse.json({ ok: true, siblings: await searchProductsByName(q) });
  }

  const { siblings, vendorId, matchedBrand } = await getBrandSiblings(
    url.searchParams.get("brand"),
    {
      name: url.searchParams.get("name"),
      categoryHint: url.searchParams.get("category"),
    },
  );

  return NextResponse.json({ ok: true, brand: matchedBrand, vendorId, siblings });
}
