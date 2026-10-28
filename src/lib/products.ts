/**
 * Server-side product data loader.
 *
 * Resolution order:
 *   1. Supabase `products` table  (if NEXT_PUBLIC_SUPABASE_URL is set)
 *   2. data/products.json snapshot (committed by scripts/snapshot-products.mjs)
 *   3. Empty list (so pages still render before the first scrape lands)
 */

import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export type Availability =
  | "InStock"
  | "OutOfStock"
  | "PreOrder"
  | "Discontinued"
  | (string & {});

export type DrinkbringProduct = {
  url: string;
  sku: string | null;
  name: string;
  /** CloudCart product id from the mirror (db/048). Optional: absent in older
   *  data/products.json snapshots, which fall back gracefully. */
  cloudcart_id?: number | null;
  description: string | null;
  ai_description?: string | null;
  ai_enriched_at?: string | null;
  category: string | null;
  brand_name: string | null;
  brand_url: string | null;
  brand_image: string | null;
  image: string | null;
  price: number | null;
  currency: string | null;
  availability: Availability | null;
  release_date: string | null;
  weight_kg: number | null;
  scraped_at: string;
};

export type DescriptionStatus = {
  total: number;
  with_description: number;
  without_description: number;
};

export type ProductQuery = {
  limit?: number;
  offset?: number;
  category?: string;
  availability?: Availability;
  search?: string;
  /** Only products still awaiting an AI description (ai_description IS NULL). */
  missingAiDescription?: boolean;
};

export type ProductPage = {
  rows: DrinkbringProduct[];
  total: number;
  source: "supabase" | "snapshot" | "empty";
};

const SNAPSHOT_PATH = resolve(process.cwd(), "data/products.json");

async function loadSnapshot(): Promise<DrinkbringProduct[]> {
  if (!existsSync(SNAPSHOT_PATH)) return [];
  const text = await readFile(SNAPSHOT_PATH, "utf-8");
  return JSON.parse(text) as DrinkbringProduct[];
}

function applySnapshotFilters(
  all: DrinkbringProduct[],
  q: ProductQuery,
): DrinkbringProduct[] {
  let rows = all;
  if (q.category) rows = rows.filter((r) => r.category === q.category);
  if (q.availability)
    rows = rows.filter((r) => r.availability === q.availability);
  if (q.missingAiDescription) rows = rows.filter((r) => !r.ai_description);
  if (q.search) {
    const needle = q.search.toLowerCase();
    rows = rows.filter(
      (r) =>
        r.name.toLowerCase().includes(needle) ||
        (r.sku ?? "").toLowerCase().includes(needle) ||
        (r.brand_name ?? "").toLowerCase().includes(needle),
    );
  }
  return rows;
}

export async function getProducts(q: ProductQuery = {}): Promise<ProductPage> {
  const limit = q.limit ?? 50;
  const offset = q.offset ?? 0;

  // Supabase mode
  if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
    try {
      const supabase = await getSupabaseServerClient();
      let builder = supabase
        .from("products")
        .select("*", { count: "exact" })
        .order("name", { ascending: true })
        .range(offset, offset + limit - 1);
      if (q.category) builder = builder.eq("category", q.category);
      if (q.availability) builder = builder.eq("availability", q.availability);
      // Filter in the DB (not after paging) so the page is never accidentally
      // empty when page 1 happens to be all-enriched rows. All unenriched rows
      // are NULL (verified — no empty strings), so a plain IS NULL is exact.
      if (q.missingAiDescription) builder = builder.is("ai_description", null);
      if (q.search) {
        const pattern = `%${q.search}%`;
        builder = builder.or(
          `name.ilike.${pattern},sku.ilike.${pattern},brand_name.ilike.${pattern}`,
        );
      }
      const { data, count, error } = await builder;
      if (error) throw error;
      return {
        rows: (data ?? []) as DrinkbringProduct[],
        total: count ?? 0,
        source: "supabase",
      };
    } catch {
      // fall through to snapshot
    }
  }

  // Snapshot mode
  const snapshot = await loadSnapshot();
  if (snapshot.length === 0) {
    return { rows: [], total: 0, source: "empty" };
  }
  const filtered = applySnapshotFilters(snapshot, q);
  return {
    rows: filtered.slice(offset, offset + limit),
    total: filtered.length,
    source: "snapshot",
  };
}

export async function getProductFacets(): Promise<{
  categories: { name: string; count: number }[];
  brands: { name: string; count: number }[];
  availabilityBreakdown: { name: string; count: number }[];
  total: number;
}> {
  // Supabase mode: aggregate via dedicated views (see db/009_product_facets.sql).
  if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
    try {
      const supabase = await getSupabaseServerClient();
      const [cats, brands, avails, totalRes] = await Promise.all([
        supabase.from("product_category_counts").select("name, count").limit(50),
        supabase.from("product_brand_counts").select("name, count").limit(50),
        supabase.from("product_availability_counts").select("name, count"),
        supabase.from("products").select("*", { count: "exact", head: true }),
      ]);
      const toNum = (
        rows: { name: string; count: number | string }[] | null | undefined,
      ) =>
        (rows ?? []).map((r) => ({ name: r.name, count: Number(r.count) }));
      return {
        categories: toNum(cats.data),
        brands: toNum(brands.data),
        availabilityBreakdown: toNum(avails.data),
        total: totalRes.count ?? 0,
      };
    } catch {
      // fall through to snapshot
    }
  }

  const snapshot = await loadSnapshot();
  const bump = (m: Map<string, number>, key: string | null | undefined) => {
    if (!key) return;
    m.set(key, (m.get(key) ?? 0) + 1);
  };
  const cat = new Map<string, number>();
  const brand = new Map<string, number>();
  const avail = new Map<string, number>();
  for (const row of snapshot) {
    bump(cat, row.category);
    bump(brand, row.brand_name);
    bump(avail, row.availability);
  }
  const toEntries = (m: Map<string, number>) =>
    [...m.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);
  return {
    categories: toEntries(cat).slice(0, 12),
    brands: toEntries(brand).slice(0, 12),
    availabilityBreakdown: toEntries(avail),
    total: snapshot.length,
  };
}

/** Most-recent cloudcart_synced_at across all products, or null if never synced. */
export async function getProductsLastSync(): Promise<string | null> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  try {
    const supabase = await getSupabaseServerClient();
    const { data, error } = await supabase
      .from("products")
      .select("cloudcart_synced_at")
      .not("cloudcart_synced_at", "is", null)
      .order("cloudcart_synced_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data?.cloudcart_synced_at) return null;
    return data.cloudcart_synced_at as string;
  } catch {
    return null;
  }
}

/**
 * Backfill helper for the "За одобрение" / "За качване" stages.
 *
 * getPendingPushes() rows carry only name/url/cloudcart_id and the AI/push
 * stamps — no category or price. To fill the catalog table's Категория / Цена
 * columns we look the same products up in the `products` table by their
 * cloudcart_id. Returns a Map keyed by cloudcart_id; any product not found is
 * simply absent, and the UI renders "—" rather than fabricating a value.
 */
export type ProductMeta = {
  category: string | null;
  price: number | null;
  currency: string | null;
  sku: string | null;
  image: string | null;
};

export async function getProductsByCloudcartIds(
  ids: number[],
): Promise<Map<number, ProductMeta>> {
  const out = new Map<number, ProductMeta>();
  const unique = [...new Set(ids.filter((n) => Number.isFinite(n)))];
  if (unique.length === 0) return out;
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return out;
  try {
    const supabase = await getSupabaseServerClient();
    const { data, error } = await supabase
      .from("products")
      .select("cloudcart_id, category, price, currency, sku, image")
      .in("cloudcart_id", unique);
    if (error || !data) return out;
    for (const row of data as Array<{
      cloudcart_id: number | null;
      category: string | null;
      price: number | null;
      currency: string | null;
      sku: string | null;
      image: string | null;
    }>) {
      if (row.cloudcart_id == null) continue;
      out.set(Number(row.cloudcart_id), {
        category: row.category,
        price: row.price,
        currency: row.currency,
        sku: row.sku,
        image: row.image,
      });
    }
  } catch {
    // leave the map empty — callers render "—" for missing meta
  }
  return out;
}

/**
 * Name + category of mirror products by CloudCart id, for rows that only know a
 * live variant (the „За редакция“ report's site-only stock). Batched so a long
 * id list never builds an over-long query string. Missing ids are absent.
 */
export async function getProductNamesByCloudcartIds(
  ids: number[],
): Promise<Map<number, { name: string; category: string | null }>> {
  const out = new Map<number, { name: string; category: string | null }>();
  const unique = [...new Set(ids.filter((n) => Number.isFinite(n)))];
  if (unique.length === 0 || !process.env.NEXT_PUBLIC_SUPABASE_URL) return out;
  try {
    const supabase = await getSupabaseServerClient();
    for (let i = 0; i < unique.length; i += 200) {
      const { data, error } = await supabase
        .from("products")
        .select("cloudcart_id, name, category")
        .in("cloudcart_id", unique.slice(i, i + 200));
      if (error || !data) continue;
      for (const row of data as Array<{
        cloudcart_id: number | null;
        name: string | null;
        category: string | null;
      }>) {
        if (row.cloudcart_id == null || !row.name) continue;
        out.set(Number(row.cloudcart_id), { name: row.name, category: row.category });
      }
    }
  } catch {
    // leave the map empty — callers fall back to a generic label
  }
  return out;
}

/* ---------------------------------------------------------------------------
   Same-brand siblings (for auto-linking "related products" on upload)
--------------------------------------------------------------------------- */

/** A same-brand product to offer as a CloudCart "related product". */
export type BrandSibling = {
  cloudcartId: number;
  name: string;
  image: string | null;
  price: number | null;
  category: string | null;
};

export type BrandSiblingsResult = {
  /** Up to `limit` same-vendor products, most-relevant first. */
  siblings: BrandSibling[];
  /** CloudCart vendor id shared by the siblings — for assigning the freshly
   *  created product to that vendor (it ships with none otherwise). Null when it
   *  can't be determined. */
  vendorId: string | null;
  /** The brand string that actually matched, for display. */
  matchedBrand: string | null;
};

type SiblingRow = {
  cloudcart_id: number | null;
  name: string;
  image: string | null;
  price: number | null;
  category: string | null;
  availability: string | null;
  brand_name: string | null;
  cloudcart_raw: { vendor_id?: number | string | null } | null;
};

const SIBLING_SELECT =
  "cloudcart_id, name, image, price, category, availability, brand_name, cloudcart_raw";
/** Fetch this many candidates before ranking/trimming to the final few. */
const SIBLING_POOL = 60;

function vendorIdOf(row: SiblingRow): string | null {
  const v = row.cloudcart_raw?.vendor_id;
  return v == null || v === "" ? null : String(v);
}

/**
 * A few `brand_name` values in the mirror are comma-lists rather than a brand —
 * "Baileys, Cadbury, Lir, Guiness, Famous Grouse" spans 47 unrelated products.
 * Matching one would cross-link whole different producers, so they're skipped.
 */
export function isMultiBrandName(brand: string | null | undefined): boolean {
  return (brand ?? "").includes(",");
}

/**
 * Find products of the SAME brand (CloudCart vendor) as a product being created,
 * to link as "related products" on the storefront. Also returns the shared
 * CloudCart vendor_id so the new product can be assigned to that vendor.
 *
 * `products.brand_name` IS the CloudCart vendor name (they're 1:1) and is
 * indexed. Match, most-precise first:
 *   1. exact, case-insensitive:      brand_name = brand
 *   2. brand's cyrillic→latin alias: brand_name = aliasFor(brand)
 *   3. the brand as a substring:     brand_name ILIKE %brand%  (fuzzy)
 * The fuzzy step can span several vendors, so only the dominant vendor's rows
 * are kept — the ones we link are always genuinely one brand.
 *
 * When no brand is supplied (Frina's Microinvest sheets have no brand column, so
 * this is the NORMAL case) one is derived from the product name with
 * `extractBrandName` — the same Claude-haiku extractor the brand slide uses,
 * cached per-process. This used to be "the longest distinctive token of the
 * name", which picked „червено" out of „Червено вино Tagaro Gravita…" and would
 * have cross-linked unrelated red wines.
 *
 * Best-effort throughout: any error returns an empty result, because linking
 * must never block a create.
 */
export async function getBrandSiblings(
  brand: string | null | undefined,
  opts: {
    name?: string | null;
    categoryHint?: string | null;
    excludeCloudcartId?: number | null;
    limit?: number;
  } = {},
): Promise<BrandSiblingsResult> {
  const empty: BrandSiblingsResult = { siblings: [], vendorId: null, matchedBrand: null };
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return empty;

  // Offer more than the 6 that get linked, so the panel has alternatives to
  // swap in when the auto-pick includes something wrong.
  const limit = opts.limit ?? 12;
  const exclude = opts.excludeCloudcartId ?? null;
  const categoryHint = (opts.categoryHint ?? "").trim() || null;

  let effectiveBrand = (brand ?? "").trim();
  if (!effectiveBrand && opts.name) {
    try {
      const { extractBrandName } = await import("@/lib/brand-logo");
      effectiveBrand = (await extractBrandName(opts.name)).trim();
    } catch {
      // no key / model hiccup → fall through with no brand, returns empty below
    }
  }
  if (!effectiveBrand) return empty;

  // Ordered candidate brand patterns. Exact matches use a wildcard-free ILIKE
  // (case-insensitive equality); the fuzzy fallback wraps the brand in %…%.
  // ILIKE wildcards in a value are escaped so a stray %/_ is matched literally.
  const esc = (t: string) => t.replace(/([%_\\])/g, "\\$1");
  const exact: Array<{ pattern: string; label: string }> = [];
  const fuzzy: Array<{ pattern: string; label: string }> = [];
  const seen = new Set<string>();
  const addExact = (v: string | null | undefined) => {
    const t = (v ?? "").trim();
    if (!t || seen.has(`=${t.toLowerCase()}`)) return;
    seen.add(`=${t.toLowerCase()}`);
    exact.push({ pattern: esc(t), label: t });
  };
  const addFuzzy = (v: string | null | undefined) => {
    const t = (v ?? "").trim();
    // Guard against noise: a 1–2 char %pattern% would match half the catalog.
    if (t.length < 3 || seen.has(`~${t.toLowerCase()}`)) return;
    seen.add(`~${t.toLowerCase()}`);
    fuzzy.push({ pattern: `%${esc(t)}%`, label: t });
  };

  const { aliasFor } = await import("@/lib/scrape/brand-aliases.mjs");
  const aliases: string[] = aliasFor(effectiveBrand.toLowerCase()) ?? [];
  addExact(effectiveBrand);
  for (const a of aliases) addExact(a);
  // Only reached when NO exact match: catches partial brands ("Chivas" →
  // "Chivas regal") and the cyrillic spelling of a latin brand.
  addFuzzy(effectiveBrand);
  for (const a of aliases) addFuzzy(a);

  try {
    const supabase = await getSupabaseServerClient();

    const fetchRows = async (
      pattern: string,
      column: "brand_name" | "name" = "brand_name",
    ): Promise<SiblingRow[]> => {
      let q = supabase
        .from("products")
        .select(SIBLING_SELECT)
        .ilike(column, pattern)
        .not("cloudcart_id", "is", null)
        .limit(SIBLING_POOL);
      if (exclude != null) q = q.neq("cloudcart_id", exclude);
      const { data, error } = await q;
      if (error || !data) return [];
      return (data as SiblingRow[]).filter(
        (r) => r.cloudcart_id != null && !isMultiBrandName(r.brand_name),
      );
    };

    /** Rows → the vendor id most of them share, and only that vendor's rows. */
    const dominantVendor = (rows: SiblingRow[]) => {
      const freq = new Map<string, number>();
      for (const r of rows) {
        const v = vendorIdOf(r);
        if (v) freq.set(v, (freq.get(v) ?? 0) + 1);
      }
      let vendorId: string | null = null;
      let best = 0;
      for (const [v, n] of freq) {
        if (n > best) {
          best = n;
          vendorId = v;
        }
      }
      return { vendorId, rows: vendorId ? rows.filter((r) => vendorIdOf(r) === vendorId) : rows };
    };

    const rank = (rows: SiblingRow[]): SiblingRow[] => {
      const inStock = (r: SiblingRow) => (/instock/i.test(r.availability ?? "") ? 0 : 1);
      const sameCat = (r: SiblingRow) => (categoryHint && r.category === categoryHint ? 0 : 1);
      return [...rows].sort(
        (a, b) =>
          sameCat(a) - sameCat(b) ||
          inStock(a) - inStock(b) ||
          (a.name ?? "").localeCompare(b.name ?? ""),
      );
    };

    const finish = (rows: SiblingRow[], vendorId: string | null) => {
      const siblings: BrandSibling[] = rank(rows)
        .slice(0, limit)
        .map((r) => ({
          cloudcartId: Number(r.cloudcart_id),
          name: r.name,
          image: r.image,
          price: r.price,
          category: r.category,
        }));
      return siblings.length ? { siblings, vendorId, matchedBrand: effectiveBrand } : null;
    };

    for (const c of [...exact, ...fuzzy]) {
      const rows = await fetchRows(c.pattern);
      if (rows.length === 0) continue;
      // Keep only the dominant vendor's rows so the links are truly one brand
      // (matters for the fuzzy %brand% step; a no-op for exact-brand matches).
      const { vendorId, rows: scoped } = dominantVendor(rows);
      const out = finish(scoped, vendorId);
      if (out) return out;
    }

    // Last resort: the shop's VENDOR name doesn't always match the brand on the
    // label. „Le Petit Balthazar" is filed under vendor „Pierrick Harrang Wine",
    // and a different producer owns the vendor „Balthazar" outright — so a fuzzy
    // brand_name match would have cross-linked two wineries. Instead, find the
    // bottles whose NAME carries the brand, then link that group's own vendor.
    if (effectiveBrand.length >= 3) {
      const byName = await fetchRows(`%${esc(effectiveBrand)}%`, "name");
      if (byName.length > 0) {
        const { vendorId, rows: scoped } = dominantVendor(byName);
        // Only trust it when the group really is one vendor; a brand word that
        // several producers use would otherwise link across them.
        if (vendorId && scoped.length >= 2) {
          // Widen from "bottles whose name says the brand" to "everything that
          // vendor makes", so the whole range is offered rather than the two
          // that happen to spell the brand out.
          const vendorBrand = scoped[0].brand_name;
          const full = vendorBrand ? await fetchRows(esc(vendorBrand)) : [];
          const pool = full.filter((r) => vendorIdOf(r) === vendorId);
          const out = finish(pool.length >= scoped.length ? pool : scoped, vendorId);
          if (out) return out;
        }
      }
    }
  } catch {
    // fall through to empty — linking is best-effort and must never block create
  }
  // Brand WAS resolved, we just found no siblings/vendor for it. Return the brand
  // (not the bare `empty`) so callers can tell "brand X has no vendor in the shop
  // yet" — the signal the upload panel uses to warn for a manual vendor — apart
  // from "couldn't identify a brand at all".
  return { siblings: [], vendorId: null, matchedBrand: effectiveBrand };
}

/**
 * Name search over the mirror, for the panel's „добави друг продукт" picker when
 * the auto-detected brand group misses something. Returns the same shape as the
 * siblings so the two lists render through one component.
 */
export async function searchProductsByName(
  query: string,
  opts: { excludeCloudcartId?: number | null; limit?: number } = {},
): Promise<BrandSibling[]> {
  const q = query.trim();
  if (q.length < 2 || !process.env.NEXT_PUBLIC_SUPABASE_URL) return [];
  try {
    const supabase = await getSupabaseServerClient();
    let sel = supabase
      .from("products")
      .select("cloudcart_id, name, image, price, category")
      .ilike("name", `%${q.replace(/([%_\\])/g, "\\$1")}%`)
      .not("cloudcart_id", "is", null)
      .limit(opts.limit ?? 8);
    if (opts.excludeCloudcartId != null) {
      sel = sel.neq("cloudcart_id", opts.excludeCloudcartId);
    }
    const { data, error } = await sel;
    if (error || !data) return [];
    return data.map((r) => ({
      cloudcartId: Number(r.cloudcart_id),
      name: r.name as string,
      image: (r.image as string | null) ?? null,
      price: (r.price as number | null) ?? null,
      category: (r.category as string | null) ?? null,
    }));
  } catch {
    return [];
  }
}

export async function getProductDescriptionStatus(): Promise<DescriptionStatus> {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
    try {
      const supabase = await getSupabaseServerClient();
      const { data, error } = await supabase
        .from("product_description_status")
        .select("total, with_description, without_description")
        .maybeSingle();
      if (error || !data) throw error ?? new Error("no row");
      return {
        total: Number(data.total),
        with_description: Number(data.with_description),
        without_description: Number(data.without_description),
      };
    } catch {
      // fall through to snapshot
    }
  }
  const snapshot = await loadSnapshot();
  // No ai_description on snapshot rows — treat all as without_description so
  // the dashboard surfaces the gap honestly.
  return {
    total: snapshot.length,
    with_description: 0,
    without_description: snapshot.length,
  };
}
