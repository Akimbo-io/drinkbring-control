/**
 * GET /api/products/search?q=макалан — lightweight product lookup for pickers
 * (Video Studio's product search). Matches name / SKU / brand, returns the
 * fields the studio card needs. Capped small; this is a typeahead, not a list.
 *
 * Catalog names are mostly Latin ("Macallan") while Bulgarian users type
 * cyrillic ("макалан") — naive transliteration won't bridge that (makalan ≠
 * macallan), so we reuse the matcher's curated brand-alias map.
 */
import { NextResponse } from "next/server";
import { getProducts } from "@/lib/products";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { aliasFor } from "@/lib/scrape/brand-aliases.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The query as typed, plus a brand-alias-expanded variant when it differs. */
function queryVariants(q: string): string[] {
  const low = q.toLowerCase();
  const expanded = low
    .split(/\s+/)
    .map((tok) => (aliasFor(tok)?.[0] as string | undefined) ?? tok)
    .join(" ");
  return expanded !== low ? [q, expanded] : [q];
}

export async function GET(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim();
  if (q.length < 2 || q.length > 80) {
    return NextResponse.json({ ok: true, products: [] });
  }

  const seen = new Set<string>();
  const products: unknown[] = [];
  for (const variant of queryVariants(q)) {
    const { rows } = await getProducts({ search: variant, limit: 12 });
    for (const p of rows) {
      const key = p.url ?? `${p.sku}-${p.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      products.push({
        sku: p.sku,
        name: p.name,
        category: p.category,
        brand_name: p.brand_name,
        description: p.description,
        price: p.price,
        // discount_price (db/037) drives the offer composer's −XX% preview + gate.
        // getProducts selects *, so it's present on the row even though the type omits it.
        discount_price: (p as { discount_price?: number | null }).discount_price ?? null,
        currency: p.currency,
        image: p.image,
        url: p.url,
      });
      if (products.length >= 12) break;
    }
    if (products.length >= 12) break;
  }
  return NextResponse.json({ ok: true, products });
}
