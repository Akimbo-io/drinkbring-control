/**
 * Catalog upload de-duplication.
 *
 * After a supplier sheet is parsed, match each row against the products we
 * already carry (the local CloudCart mirror in Supabase `products`) so the
 * reviewer is warned before re-creating something that already exists.
 *
 * Reuses the battle-tested fuzzy matcher from competitor price-matching
 * (`src/lib/scrape/matcher.mjs`): volume/vintage/brand-lead/colour aware,
 * Cyrillic<->Latin via brand aliases. Verified to work on wines unchanged.
 *
 * Best-effort by design: any failure (no DB, query error, matcher throw) yields
 * "no duplicate" rather than blocking the upload.
 */
import { getSupabaseServerClient } from "@/lib/supabase/server";
// .mjs imported straight from TS (allowJs); same pattern as
// src/app/api/products/search/route.ts importing brand-aliases.mjs.
import { buildIndex, findMatches } from "@/lib/scrape/matcher.mjs";

/** A product we already carry that an uploaded row likely duplicates. */
export type DuplicateMatch = {
  /** CloudCart product id (our `products.id`). */
  productId: number;
  name: string;
  price: number | null;
  /** Storefront link (`products.url`), for a quick eyeball check. */
  url: string | null;
  /** 0..1 fuzzy-match confidence. */
  confidence: number;
  /** >=0.60 = likely the same product; below = worth a look. */
  tier: "likely" | "possible";
};

/** The fields the matcher needs from an uploaded row. */
export type DedupInput = {
  name: string;
  volume?: string | null;
  price?: number | null;
};

// Surface anything from this floor up; >=LIKELY is the "probably exists" tier.
// Calibrated on the real Оферта Вино.xlsx dry run (29 likely / 19 possible / 28
// none across 76 wines).
const LIKELY = 0.6;
const FLOOR = 0.45;

/**
 * Convert a sheet volume token to millilitres for the matcher's volume guard.
 *   "0.750" / "0,75" -> 750 · "1.5" -> 1500 · "750" -> 750
 * Multipacks ("6х0.750") return null — they aren't a single-bottle volume and
 * the matcher skips bundles anyway.
 */
function volumeToMl(volume: string | null | undefined): number | null {
  if (!volume) return null;
  const s = String(volume).trim();
  if (/[x×х]/i.test(s)) return null; // multipack, not a bottle size
  const n = parseFloat(s.replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return null;
  // < 10 means litres (0.75, 1.5, 3); otherwise it's already in ml.
  return n < 10 ? Math.round(n * 1000) : Math.round(n);
}

type IndexProduct = { id: number; name: string; price: number | null; url: string | null };

/** Load the whole product mirror (lean columns) for matching, paged past the
 *  PostgREST 1000-row cap. */
async function loadProductsForMatch(): Promise<IndexProduct[]> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return [];
  const supabase = await getSupabaseServerClient();
  const out: IndexProduct[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("products")
      .select("id,name,price,url")
      .range(from, from + PAGE - 1);
    if (error || !data || data.length === 0) break;
    for (const r of data as Array<{
      id: number;
      name: string | null;
      price: number | string | null;
      url: string | null;
    }>) {
      if (!r.name) continue;
      out.push({
        id: Number(r.id),
        name: r.name,
        price: r.price == null ? null : Number(r.price),
        url: r.url,
      });
    }
    if (data.length < PAGE) break;
  }
  return out;
}

/**
 * For each input row return its best existing-catalog match (and up to two
 * runner-ups). The result array is aligned 1:1 with `rows`.
 */
export async function findCatalogDuplicates(
  rows: DedupInput[],
): Promise<Array<{ duplicate: DuplicateMatch | null; alternatives: DuplicateMatch[] }>> {
  const empty = rows.map(() => ({
    duplicate: null as DuplicateMatch | null,
    alternatives: [] as DuplicateMatch[],
  }));

  let products: IndexProduct[];
  try {
    products = await loadProductsForMatch();
  } catch {
    return empty; // dedup is best-effort; never block the upload
  }
  if (products.length === 0) return empty;

  const index = buildIndex(products);
  const byId = new Map(products.map((p) => [p.id, p]));

  const toMatch = (m: { productId: number; confidence: number }): DuplicateMatch | null => {
    const p = byId.get(m.productId);
    if (!p) return null;
    return {
      productId: p.id,
      name: p.name,
      price: p.price,
      url: p.url,
      confidence: m.confidence,
      tier: m.confidence >= LIKELY ? "likely" : "possible",
    };
  };

  return rows.map((row) => {
    if (!row.name?.trim()) return { duplicate: null, alternatives: [] };
    let matches: Array<{ productId: number; confidence: number }>;
    try {
      matches = findMatches(row.name, volumeToMl(row.volume), products, index, {
        threshold: FLOOR,
      });
    } catch {
      return { duplicate: null, alternatives: [] };
    }
    const mapped = matches
      .map(toMatch)
      .filter((x): x is DuplicateMatch => x != null);
    return { duplicate: mapped[0] ?? null, alternatives: mapped.slice(1, 3) };
  });
}
