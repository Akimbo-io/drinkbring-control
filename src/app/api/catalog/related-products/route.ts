/**
 * GET /api/catalog/related-products?brand=&name=&category=
 *
 * Review-sheet preview: the same-brand siblings that will be auto-linked as
 * CloudCart "related products" when this row is created. Read-only — it calls
 * the SAME getBrandSiblings() the create route uses, so the preview matches
 * exactly what gets linked.
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { getBrandSiblings } from "@/lib/products";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!(await getAuthUser())) return unauthorized();

  const url = new URL(req.url);
  const brand = url.searchParams.get("brand");
  const name = url.searchParams.get("name");
  const category = url.searchParams.get("category");

  const { siblings, vendorId, matchedBrand } = await getBrandSiblings(brand, {
    name,
    categoryHint: category,
  });

  return NextResponse.json({
    ok: true,
    brand: matchedBrand,
    vendorId,
    siblings,
  });
}
