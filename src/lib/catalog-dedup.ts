/**
 * Catalog upload de-duplication.
 *
 * After a supplier sheet is parsed, match each row against the products we
 * already carry so the reviewer never re-creates something the shop sells.
 *
 * Match order (see findCatalogDuplicates):
 *   1. EXACT Код against the live CloudCart variant index: certain.
 *   2. Strict name rules (src/lib/catalog-dedup-rules.ts) against the catalog
 *      names: brand + line + age + size must all agree for "same"; a near miss
 *      is "possible" for a human to decide.
 *
 * Catalog names come from the caller when it has a fresh CloudCart read (the
 * „Провери за дубликати" re-check), otherwise from the Supabase `products`
 * mirror (synced daily by sync-all).
 *
 * Best-effort by design: any failure (no DB, query error) yields "no duplicate"
 * rather than blocking the upload.
 */
import { getSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildNameIndex,
  findNameDuplicates,
  type CatalogProduct,
  type DedupVerdict,
  type NameDuplicate,
} from "@/lib/catalog-dedup-rules";
import {
  RECENT_PRODUCT_SELECT,
  isRecentProduct,
  lastChangedLabel,
  type ProductRecency,
} from "@/lib/product-window";
import { getProductWindowMonths } from "@/lib/product-window-settings";

/** A product we already carry that an uploaded row likely duplicates. */
export type DuplicateMatch = {
  /** CloudCart product id (-1 when only the Код is known). */
  productId: number;
  name: string;
  price: number | null;
  /** Storefront link, for a quick eyeball check. */
  url: string | null;
  /** 0..1 confidence: 1 for an exact Код; word overlap for a name match. */
  confidence: number;
  /** Legacy two-level flag, kept for older saved batches: "likely" = probably
   *  exists, "possible" = worth a look. Derived from `verdict` for new rows. */
  tier: "likely" | "possible";
  /** Strict-rule outcome (rows checked from 28 Oct 2026 on). "same" = it IS
   *  this shop product (not new); "possible" = a human should decide.
   *  Absent on rows saved before: the review screen treats those as "possible". */
  verdict?: DedupVerdict;
  /** How it was matched. */
  by?: "code" | "name";
  /** Why a name match is only "possible" (Bulgarian, for the reviewer). */
  reasons?: string[];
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
   *  is the authoritative duplicate signal. */
  sku?: string | null;
};

/** The live variant index (from CloudCart), passed in so the exact-Код match can
 *  run without a second fetch. Readonly + minimal so getVariantIndexBySku's
 *  richer LiveVariant map assigns straight in (covariance). */
export type VariantIndex = {
  bySku: ReadonlyMap<string, { productId: number | null; quantity?: number | null }>;
  dupeSkus: ReadonlySet<string>;
};

/** A catalog product as the matcher needs it (CloudCart id + name). The
 *  ProductRecency fields (dates, stock) feed the "стар продукт" label; all
 *  optional, unknown = recent. */
export type CatalogEntry = CatalogProduct & {
  price?: number | null;
  url?: string | null;
} & ProductRecency;

/** oldSince for a catalog entry: its last-change date when it is NOT recent. */
export function oldSinceOf(r: ProductRecency, months?: number): string | null {
  return isRecentProduct(r, { months }) ? null : lastChangedLabel(r);
}

/** Load the product mirror (lean columns), paged past the PostgREST 1000-row
 *  cap. Keyed by `cloudcart_id`: the mirror's own `id` is an internal number,
 *  NOT the CloudCart product id the variant index points at. */
async function loadMirrorProducts(): Promise<CatalogEntry[]> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return [];
  const supabase = await getSupabaseServerClient();
  const out: CatalogEntry[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("products")
      .select(`cloudcart_id,name,price,url,${RECENT_PRODUCT_SELECT}`)
      .range(from, from + PAGE - 1);
    if (error || !data || data.length === 0) break;
    for (const r of data as unknown as Array<
      {
        cloudcart_id: number | null;
        name: string | null;
        price: number | string | null;
        url: string | null;
      } & ProductRecency
    >) {
      if (!r.name || r.cloudcart_id == null) continue;
      out.push({
        id: Number(r.cloudcart_id),
        name: r.name,
        price: r.price == null ? null : Number(r.price),
        // Parked urls ("moved:<id>", db/048) are not links.
        url: r.url && /^https?:/.test(r.url) ? r.url : null,
        date_modified: r.date_modified ?? null,
        date_added: r.date_added ?? null,
        stock_qty: r.stock_qty ?? null,
      });
    }
    if (data.length < PAGE) break;
  }
  return out;
}

const toMatch = (
  d: NameDuplicate,
  p: CatalogEntry | undefined,
  oldSince: string | null,
): DuplicateMatch => ({
  productId: d.productId,
  name: d.name,
  price: p?.price ?? null,
  url: p?.url ?? null,
  confidence: d.score,
  tier: d.verdict === "same" ? "likely" : "possible",
  verdict: d.verdict,
  by: "name",
  reasons: d.reasons,
  oldSince,
});

/**
 * For each input row return its best existing-catalog match (and up to two
 * runner-ups). The result array is aligned 1:1 with `rows`.
 *
 *   1. EXACT Код (SKU) against the live variant index: the authoritative key.
 *      Microinvest sheets carry the shop's OWN Код, so an exact hit is a certain
 *      duplicate no matter how the name is spelled.
 *   2. Strict name rules for rows whose Код the shop doesn't carry. This is what
 *      catches the products that exist WITHOUT a Код on their variant (e.g.
 *      „ХЕНЕСИ ХО 0.7/40“ ↔ „Коняк Hennessy XO 700ml“).
 *
 * `catalog` = fresh CloudCart names when the caller has them; otherwise the
 * mirror is read. `variantIndex` is optional; without it the Код step is skipped.
 */
export async function findCatalogDuplicates(
  rows: DedupInput[],
  variantIndex?: VariantIndex | null,
  catalog?: CatalogEntry[] | null,
): Promise<Array<{ duplicate: DuplicateMatch | null; alternatives: DuplicateMatch[] }>> {
  let products: CatalogEntry[] = catalog ?? [];
  if (!catalog) {
    try {
      products = await loadMirrorProducts();
    } catch {
      products = []; // dedup is best-effort; the Код path below still works
    }
  }
  if (products.length === 0 && !variantIndex) {
    return rows.map(() => ({ duplicate: null, alternatives: [] }));
  }

  const index = products.length > 0 ? buildNameIndex(products) : null;
  const byId = new Map(products.map((p) => [p.id, p]));

  // Recent-product window: a match to an OLD product (not changed in the window,
  // no stock) is still a duplicate, just labelled „стар продукт“. Stock comes
  // from the entry, else from the live variant index (summed per product).
  let months: number | undefined;
  try {
    months = await getProductWindowMonths();
  } catch {
    months = undefined; // env/default window
  }
  const liveStock = new Map<number, number>();
  for (const v of variantIndex?.bySku.values() ?? []) {
    if (v.productId == null || v.quantity == null) continue;
    liveStock.set(v.productId, (liveStock.get(v.productId) ?? 0) + v.quantity);
  }
  const oldSinceFor = (productId: number | null | undefined): string | null => {
    if (productId == null) return null;
    const p = byId.get(productId);
    if (!p) return null; // unknown product = unknown date = recent
    return oldSinceOf({ ...p, stock_qty: p.stock_qty ?? liveStock.get(productId) ?? null }, months);
  };

  // Products some row of THIS sheet already matched by exact Код. A second row
  // that only name-matches one of them is a sheet-internal repeat (old + new
  // code, or a different ABV), so it can't be a confident "same".
  const claimed = new Set<number>();
  for (const r of rows) {
    const code = r.sku?.trim();
    const pid = code ? variantIndex?.bySku.get(code)?.productId : null;
    if (pid != null) claimed.add(pid);
  }

  return rows.map((row) => {
    const code = row.sku?.trim();
    if (code && variantIndex?.bySku.has(code)) {
      const productId = variantIndex.bySku.get(code)?.productId ?? null;
      const p = productId != null ? byId.get(productId) : undefined;
      const dup: DuplicateMatch = {
        productId: productId ?? -1,
        // The name list may not carry this id; naming it by its Код is enough.
        name: p?.name ?? `Продукт с Код ${code}`,
        price: p?.price ?? null,
        url: p?.url ?? null,
        confidence: 1,
        tier: "likely",
        verdict: "same",
        by: "code",
        oldSince: oldSinceFor(productId),
      };
      return { duplicate: dup, alternatives: [] };
    }

    if (!row.name?.trim() || !index) return { duplicate: null, alternatives: [] };
    let found: NameDuplicate[];
    try {
      found = findNameDuplicates(row.name, row.volume, index, claimed, 3);
    } catch {
      return { duplicate: null, alternatives: [] };
    }
    const mapped = found.map((d) => toMatch(d, byId.get(d.productId), oldSinceFor(d.productId)));
    return { duplicate: mapped[0] ?? null, alternatives: mapped.slice(1, 3) };
  });
}
