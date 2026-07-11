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
