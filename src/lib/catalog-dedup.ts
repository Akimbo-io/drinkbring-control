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
import {
  RECENT_PRODUCT_SELECT,
  isRecentProduct,
  lastChangedLabel,
  type ProductRecency,
} from "@/lib/product-window";
import { getProductWindowMonths } from "@/lib/product-window-settings";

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
  /**
   * Set (YYYY-MM-DD of its last CloudCart change) when the matched product is
   * OLD: not changed within the recent window and not in stock
   * (src/lib/product-window.ts). Dedup still matches against every product, so
   * an old bottle is never re-created as new; this only tells the operator the
   * existing product is a stale record. Absent/null = recent or unknown.
   */
  oldSince?: string | null;
};

/** The fields the matcher needs from an uploaded row. */
export type DedupInput = {
  name: string;
  volume?: string | null;
  price?: number | null;
  /** The row's Код (Microinvest SKU). An EXACT match against a live variant code
   *  is the authoritative duplicate signal — see findCatalogDuplicates. */
  sku?: string | null;
};

/** The live variant index (from CloudCart), passed in so the exact-Код match can
 *  run without a second fetch. Readonly + minimal so getVariantIndexBySku's
 *  richer LiveVariant map assigns straight in (covariance). */
export type VariantIndex = {
  bySku: ReadonlyMap<string, { productId: number | null }>;
  dupeSkus: ReadonlySet<string>;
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

type IndexProduct = {
  id: number;
  name: string;
  price: number | null;
  url: string | null;
  /** YYYY-MM-DD last change when the product is outside the recent window. */
  oldSince: string | null;
};

/** oldSince for a mirror row: its last-change date when it is NOT recent. */
export function oldSinceOf(r: ProductRecency, months?: number): string | null {
  return isRecentProduct(r, { months }) ? null : lastChangedLabel(r);
}

/** Load the whole product mirror (lean columns) for matching, paged past the
 *  PostgREST 1000-row cap. */
async function loadProductsForMatch(): Promise<IndexProduct[]> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return [];
  const months = await getProductWindowMonths();
  const supabase = await getSupabaseServerClient();
  const out: IndexProduct[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("products")
      .select(`id,name,price,url,${RECENT_PRODUCT_SELECT}`)
      .range(from, from + PAGE - 1);
    if (error || !data || data.length === 0) break;
    for (const r of data as unknown as Array<
      {
        id: number;
        name: string | null;
        price: number | string | null;
        url: string | null;
      } & ProductRecency
    >) {
      if (!r.name) continue;
      out.push({
        id: Number(r.id),
        name: r.name,
        price: r.price == null ? null : Number(r.price),
        url: r.url,
        oldSince: oldSinceOf(r, months),
      });
    }
    if (data.length < PAGE) break;
  }
  return out;
}

/**
 * For each input row return its best existing-catalog match (and up to two
 * runner-ups). The result array is aligned 1:1 with `rows`.
 *
 * Match order:
 *   1. EXACT Код (SKU) against the live variant index — the authoritative key.
 *      Microinvest sheets carry the shop's OWN Код, so an exact hit is a certain
 *      duplicate no matter how the name is spelled (Cyrillic vs Latin). This is
 *      what a name-only match missed: „АРДБЕГ УИЙ БИЙСТИ“ scored 0 against
 *      „Ardbeg Wee Beastie“ even though Код 23484 matched perfectly.
 *   2. Fuzzy name/volume/brand — the fallback for rows with no Код or a Код the
 *      shop doesn't carry yet.
 * `variantIndex` is optional; without it (or on any fetch failure) the function
 * behaves exactly as before — name-only.
 */
export async function findCatalogDuplicates(
  rows: DedupInput[],
  variantIndex?: VariantIndex | null,
): Promise<Array<{ duplicate: DuplicateMatch | null; alternatives: DuplicateMatch[] }>> {
  const empty = rows.map(() => ({
    duplicate: null as DuplicateMatch | null,
    alternatives: [] as DuplicateMatch[],
  }));

  let products: IndexProduct[] = [];
  try {
    products = await loadProductsForMatch();
  } catch {
    products = []; // dedup is best-effort; the Код path below still works
  }
  // With neither a name mirror NOR a variant index there is nothing to match on.
  if (products.length === 0 && !variantIndex) return empty;

  // The name-fuzzy index needs the mirror; the Код-exact path does not, so build
  // the index only when we actually have products.
  const index = products.length > 0 ? buildIndex(products) : null;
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
      oldSince: p.oldSince,
    };
  };

  return rows.map((row) => {
    // 1. EXACT Код match — authoritative, language-proof. Confidence 1.0.
    const code = row.sku?.trim();
    if (code && variantIndex?.bySku.has(code)) {
      const productId = variantIndex.bySku.get(code)?.productId ?? null;
      const p = productId != null ? byId.get(productId) : undefined;
      const dup: DuplicateMatch = {
        productId: productId ?? -1,
        // Mirror may not carry this product id (its id space can lag CloudCart),
        // so fall back to naming it by its Код — enough for the reviewer to act.
        name: p?.name ?? `Продукт с Код ${code}`,
        price: p?.price ?? null,
        url: p?.url ?? null,
        confidence: 1,
        tier: "likely",
        oldSince: p?.oldSince ?? null,
      };
      return { duplicate: dup, alternatives: [] };
    }

    // 2. Fuzzy name/volume/brand fallback — needs the name mirror.
    if (!row.name?.trim() || !index) return { duplicate: null, alternatives: [] };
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
