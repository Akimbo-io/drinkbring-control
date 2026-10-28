/**
 * FREE first source for the product-photo search: the photos competitor shops
 * already use for the same bottle.
 *
 * The competitor price agent scrapes every competitor product into
 * `public.competitor_products_raw` (db/018, db/049) — including its `image` URL —
 * and the matcher pass links rows to our catalog via `matched_product_id`
 * (→ public.products.id). Those photos are of the exact product, cost nothing,
 * and come from shops that are reachable from Vercel, unlike DuckDuckGo/Bing.
 *
 * Lookup, best first:
 *   1. BY PRODUCT: rows already matched to this product. The catalog caller knows
 *      the CloudCart product id (and maybe the SKU), so we resolve those to our
 *      products.id first (cloudcart_id, then a SKU that names exactly one
 *      product — SKUs are not unique, see db/001).
 *   2. BY NAME: the same fuzzy brand search the competitor-offer lookup uses
 *      (`competitor_offers_search` RPC, db/051), then each row is scored with the
 *      price matcher's own findMatches against a one-product index, so only rows
 *      the matcher would accept as this product survive. Gift sets are skipped by
 *      the matcher on purpose (pricing), so sets use a simpler rule: the row must
 *      itself be a set and share the name's distinctive tokens.
 *   Within each group: a row naming the product's release year first (when the
 *   product has one; rows naming a DIFFERENT year are dropped, since each year's
 *   limited release has different bottle art), then highest match confidence,
 *   then newest scrape.
 *
 * Fail-soft: no DB env, or any query error → no candidates plus a reason string;
 * the web search then runs as before.
 */
import { detectGiftSet, productReleaseYears, yearsNamedIn, type EngineOutcome } from "@/lib/image-search";
import { buildIndex, findMatches } from "@/lib/scrape/matcher.mjs";
import { distinctiveTokens, normTokens, stem } from "@/lib/competitor-tokens.mjs";
import { aliasFor } from "@/lib/scrape/brand-aliases.mjs";

export type CompetitorPhotoRow = {
  image: string | null;
  name: string;
  volume_ml: number | null;
  scraped_at: string | null;
  match_confidence?: number | null;
};

/** The two queries the lookup needs — an interface so tests can stub the DB. */
export type CompetitorPhotoDb = {
  /** Our products.id values for a CloudCart id / SKU (empty when unknown). */
  resolveProductIds(ref: { cloudcartId?: number | null; sku?: string | null }): Promise<number[]>;
  /** Raw rows matched to any of these products.id values. */
  rowsForProducts(productIds: number[]): Promise<CompetitorPhotoRow[]>;
  /** Fuzzy brand search over all raw rows (primary token + its latin alias). */
  rowsByName(primary: string, alias: string): Promise<CompetitorPhotoRow[]>;
};

type Ranked = { url: string; yr: number; conf: number; at: number };

const byYearThenConfidenceThenNewest = (a: Ranked, b: Ranked) => a.yr - b.yr || b.conf - a.conf || b.at - a.at;

/**
 * How a competitor row's name sits against the product's release year:
 * 0 = names that year, 1 = names no year (or the product has none),
 * null = names only other years, i.e. a different release: drop it. The nightly
 * price matcher links e.g. every Special Release 2019..2022 to one product, so
 * "matched to this product" alone does not mean "same bottle".
 */
export function releaseYearRank(wanted: Set<number>, rowName: string): 0 | 1 | null {
  if (!wanted.size) return 1;
  const named = yearsNamedIn(rowName);
  if (!named.size) return 1;
  for (const y of named) if (wanted.has(y)) return 0;
  return null;
}

const ts = (s: string | null) => (s ? Date.parse(s) || 0 : 0);

/** Order + dedupe image URLs from rows matched by product id. */
export function orderMatchedRows(rows: CompetitorPhotoRow[], productName = ""): string[] {
  const wanted = productReleaseYears(productName);
  const scored: Ranked[] = [];
  for (const r of rows) {
    if (!r.image) continue;
    const yr = releaseYearRank(wanted, r.name);
    if (yr === null) continue;
    scored.push({ url: r.image, yr, conf: r.match_confidence ?? 0, at: ts(r.scraped_at) });
  }
  return dedupe(scored.sort(byYearThenConfidenceThenNewest));
}

/** Keep only name-search rows that ARE this product (per the price matcher, or
 *  the set rule for gift sets), ordered best match first, newest first. */
export function orderNameRows(productName: string, rows: CompetitorPhotoRow[]): string[] {
  const set = detectGiftSet(productName).isSet;
  const wanted = productReleaseYears(productName);
  const scored: Ranked[] = [];
  if (set) {
    const want = new Set(distinctiveTokens(productName).map(stem));
    for (const r of rows) {
      if (!r.image || !detectGiftSet(r.name).isSet) continue;
      const yr = releaseYearRank(wanted, r.name);
      if (yr === null) continue;
      const have = new Set(normTokens(r.name).map(stem));
      const shared = [...want].filter((t) => have.has(t)).length;
      const need = Math.min(2, want.size);
      if (need === 0 || shared < need) continue;
      scored.push({ url: r.image, yr, conf: shared / want.size, at: ts(r.scraped_at) });
    }
  } else {
    const ours = [{ id: 1, name: productName }];
    const index = buildIndex(ours);
    for (const r of rows) {
      if (!r.image) continue;
      const yr = releaseYearRank(wanted, r.name);
      if (yr === null) continue;
      const m = findMatches(r.name, r.volume_ml, ours, index) as Array<{ productId: number; confidence: number }>;
      if (!m.length) continue;
      scored.push({ url: r.image, yr, conf: m[0].confidence, at: ts(r.scraped_at) });
    }
  }
  return dedupe(scored.sort(byYearThenConfidenceThenNewest));
}

function dedupe(list: Array<{ url: string }>): string[] {
  const out: string[] = [];
  for (const { url } of list) if (!out.includes(url)) out.push(url);
  return out;
}

/**
 * Competitor-photo candidates for one product, best first, as an EngineOutcome
 * so findProductSourceImageDetailed runs them through the same guards, ranking
 * and photo check as web results.
 */
export async function competitorPhotoCandidates(
  product: { name: string; sku?: string | null; productId?: number | null },
  db: CompetitorPhotoDb | null,
): Promise<EngineOutcome> {
  if (!db) return { engine: "competitor", status: "skipped", candidates: [], detail: "no database configured" };
  try {
    const ids = await db.resolveProductIds({ cloudcartId: product.productId ?? null, sku: product.sku ?? null });
    const matched = ids.length ? orderMatchedRows(await db.rowsForProducts(ids), product.name) : [];

    let byName: string[] = [];
    const tokens: string[] = distinctiveTokens(product.name);
    if (tokens.length) {
      // Same gate as /api/competitors/offers/search: the longest distinctive
      // token (≈ the brand), plus its cyrillic→latin alias.
      const primary = tokens.reduce((a, b) => (b.length > a.length ? b : a));
      const alias = (aliasFor(primary)?.[0] as string | undefined) ?? "";
      byName = orderNameRows(product.name, await db.rowsByName(primary, alias === primary ? "" : alias));
    }
    const candidates = dedupe([...matched, ...byName].map((url) => ({ url }))).slice(0, 12);
    return {
      engine: "competitor",
      status: "ok",
      candidates,
      detail: `${matched.length} by product match, ${byName.length} by name`,
    };
  } catch (e) {
    return { engine: "competitor", status: "error", candidates: [], detail: `lookup failed: ${(e as Error).message}` };
  }
}

/** How far back a scraped row still counts (rows for vanished URLs linger). */
const FRESH_DAYS = 120;

type SupabaseLike = {
  from: (t: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
  rpc: (fn: string, args: Record<string, unknown>) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
};

/** The real DB adapter over a Supabase client (service-role on the server). */
export function supabaseCompetitorPhotoDb(client: unknown): CompetitorPhotoDb {
  // Loosely typed on purpose: the generated client has no table types here.
  const sb = client as SupabaseLike;
  const since = () => new Date(Date.now() - FRESH_DAYS * 86_400_000).toISOString();
  return {
    async resolveProductIds({ cloudcartId, sku }) {
      if (cloudcartId != null) {
        const { data, error } = await sb.from("products").select("id").eq("cloudcart_id", cloudcartId).limit(2);
        if (error) throw new Error(error.message);
        if (data?.length) return (data as Array<{ id: number }>).map((r) => r.id);
      }
      if (sku?.trim()) {
        const { data, error } = await sb.from("products").select("id").eq("sku", sku.trim()).limit(2);
        if (error) throw new Error(error.message);
        // SKUs are not unique (db/001); only trust one that names ONE product.
        if (data?.length === 1) return [(data[0] as { id: number }).id];
      }
      return [];
    },
    async rowsForProducts(productIds) {
      const { data, error } = await sb
        .from("competitor_products_raw")
        .select("image, name, volume_ml, scraped_at, match_confidence")
        .in("matched_product_id", productIds)
        .not("image", "is", null)
        .gte("scraped_at", since())
        .order("scraped_at", { ascending: false })
        .limit(40);
      if (error) throw new Error(error.message);
      return (data ?? []) as CompetitorPhotoRow[];
    },
    async rowsByName(primary, alias) {
      const { data, error } = await sb.rpc("competitor_offers_search", {
        p_q: primary,
        p_q2: alias,
        p_since: since(),
        p_limit: 150,
        p_threshold: 0.4,
      });
      if (error) throw new Error(error.message);
      return (data ?? []) as CompetitorPhotoRow[];
    },
  };
}
