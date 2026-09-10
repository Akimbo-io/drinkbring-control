/**
 * Pulse (home page) price KPIs + approval-queue counts (sidebar badges).
 *
 * The dashboard tile needs the REAL undercut count across all matched
 * competitor pairs — not a 5-row sample. This loader fetches every product
 * that has at least one latest competitor price (minimal columns, high limit)
 * and reduces it to the numbers the Пулс page shows.
 *
 * Query + EUR normalization mirror src/lib/competitors.ts getCompetitorPriceRows.
 */
import { countNewRequests } from "@/lib/change-requests";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getPendingPushCount } from "@/lib/push";
import { getReviewQueueRemaining } from "@/lib/review-batches";
import { getWrongMatchKeys, dismissalKey } from "@/lib/competitors";

/** Statutory BGN→EUR rate (fixed by law at the 2026 euro switch). */
const BGN_PER_EUR = 1.95583;

/**
 * Offers below half our price are almost always a wrong match (a 50ml
 * miniature against a 700ml bottle). The suggestion engine quarantines them
 * (price-rules.ts minPlausibleRatio); the home-page KPI and top-5 must apply
 * the same credibility bar or bogus pairs dominate the "largest undercuts".
 */
const MIN_PLAUSIBLE_RATIO = 0.5;

/**
 * All comparison math runs in EUR (our CloudCart catalog's currency).
 * Straggler BGN rows are normalized on read — same rule as competitors.ts.
 */
function toEur(price: number | null, currency: string | null): number | null {
  if (price == null) return null;
  if (currency === "BGN") return Math.round((price / BGN_PER_EUR) * 100) / 100;
  return price;
}

export type PulseUndercut = {
  productId: number;
  productName: string;
  productSku: string | null;
  ourPrice: number;
  lowestPrice: number;
  lowestShopName: string | null;
  /** ourPrice - lowestPrice, always > 0 for an undercut. */
  diff: number;
};

export type PulsePriceMetrics = {
  /** Products with at least one matched competitor price. */
  tracked: number;
  /** Products where the lowest competitor price beats ours. */
  undercutCount: number;
  /** The five largest undercuts, biggest difference first. */
  top5: PulseUndercut[];
  /** Newest scrape_date seen across the data (YYYY-MM-DD), or null. */
  lastScrapeDate: string | null;
};

const EMPTY: PulsePriceMetrics = {
  tracked: 0,
  undercutCount: 0,
  top5: [],
  lastScrapeDate: null,
};

async function client() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  try {
    return await getSupabaseServerClient();
  } catch {
    return null;
  }
}

export async function getPulsePriceMetrics(): Promise<PulsePriceMetrics> {
  const sb = await client();
  if (!sb) return EMPTY;

  // Pairs flagged as a wrong match (db/034) must not count here either, or the
  // home tile would report a "tracked"/"undercut" the operator already rejected.
  const wrongMatch = await getWrongMatchKeys(sb);

  // All products with at least one latest competitor offer. ~847 matched
  // pairs today; the 2000 cap leaves ample headroom while bounding the query.
  const { data, error } = await sb
    .from("products")
    .select(
      `id, name, sku, price,
       competitor_prices_latest!inner (
         shop_id, price, currency, scrape_date,
         competitor_shops ( name )
       )`,
    )
    .limit(2000);
  if (error || !data) return EMPTY;

  type Row = {
    id: number;
    name: string;
    sku: string | null;
    price: number | null;
    competitor_prices_latest: Array<{
      shop_id: string;
      price: number | null;
      currency: string | null;
      scrape_date: string | null;
      competitor_shops: { name: string } | null;
    }>;
  };

  let tracked = 0;
  let lastScrapeDate: string | null = null;
  const undercuts: PulseUndercut[] = [];

  for (const p of data as unknown as Row[]) {
    let lowest: number | null = null;
    let lowestShopName: string | null = null;
    for (const c of p.competitor_prices_latest) {
      if (c.scrape_date && (!lastScrapeDate || c.scrape_date > lastScrapeDate)) {
        lastScrapeDate = c.scrape_date;
      }
      if (wrongMatch.has(dismissalKey(p.id, c.shop_id))) continue;
      const eur = toEur(c.price, c.currency);
      if (eur == null) continue;
      // Skip implausible offers (wrong product/volume matches).
      if (p.price != null && p.price > 0 && eur / p.price < MIN_PLAUSIBLE_RATIO) {
        continue;
      }
      if (lowest == null || eur < lowest) {
        lowest = eur;
        lowestShopName = c.competitor_shops?.name ?? null;
      }
    }
    if (lowest == null) continue;
    tracked += 1;
    if (p.price != null && lowest < p.price) {
      undercuts.push({
        productId: p.id,
        productName: p.name,
        productSku: p.sku,
        ourPrice: p.price,
        lowestPrice: lowest,
        lowestShopName,
        diff: p.price - lowest,
      });
    }
  }

  undercuts.sort((a, b) => b.diff - a.diff);
  return {
    tracked,
    undercutCount: undercuts.length,
    top5: undercuts.slice(0, 5),
    lastScrapeDate,
  };
}

/**
 * Approval-queue counts for the sidebar badges and the Пулс overview.
 * Cheap head:true count queries only — safe to run on every layout render.
 */
export type QueueCounts = {
  /** AI descriptions waiting for review (same source as the catalog queue). */
  catalog: number;
  /** Products saved „за одобрение от Фрина", still awaiting approval (db/052). */
  reviewQueue: number;
  /** Unpublished blog drafts awaiting review + publish. */
  blog: number;
  /** Change requests from the team still waiting for Anchor's decision (db/056). */
  requests: number;
};

/**
 * Blog posts still awaiting a human: unpublished drafts. (The separate
 * "in_review" review step was retired — drafts are reviewed and published
 * directly — so "pending blog work" is simply everything not yet published.)
 * Head-count query, no rows transferred.
 */
export async function getBlogPendingCount(): Promise<number> {
  const sb = await client();
  if (!sb) return 0;
  const { count, error } = await sb
    .from("blog_posts")
    .select("*", { count: "exact", head: true })
    .neq("status", "published");
  if (error) return 0;
  return count ?? 0;
}

export async function getQueueCounts(): Promise<QueueCounts> {
  const [catalog, reviewQueue, blog, requests] = await Promise.all([
    getPendingPushCount(),
    getReviewQueueRemaining(),
    getBlogPendingCount(),
    countNewRequests(),
  ]);
  return { catalog, reviewQueue, blog, requests };
}
