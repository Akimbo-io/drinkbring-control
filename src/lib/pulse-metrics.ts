/**
 * Pulse (home page) price KPIs + approval-queue counts (sidebar badges).
 *
 * The price tiles come from the SAME loader as /competitors
 * (getCompetitorPriceData), so the home page and the Ценови монитор can never
 * disagree. The old private loader here skipped the product window
 * (isRecentProduct) and its own rules drifted: on 21 Nov 2026 the home page said
 * "242 под цена / 441 наблюдавани" while /competitors said 107 of 229.
 */
import { countNewRequests } from "@/lib/change-requests";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getPendingPushCount } from "@/lib/push";
import { getReviewQueueRemaining } from "@/lib/review-batches";
import { dismissalKey, getCompetitorPriceData, getPriceDismissals } from "@/lib/competitors";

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
  /** Products with at least one matched competitor price (= /competitors total). */
  tracked: number;
  /** Products where the lowest competitor price beats ours (= the „Под нас“ tab). */
  undercutCount: number;
  /** The first rows of the „Под нас“ tab, in its order (Frina's pins, surest match, biggest gap). */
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
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return EMPTY;
  try {
    // Same arguments as the /competitors page, so the first row here is the
    // first row the „Започни прегледа“ button lands on.
    const dismissals = await getPriceDismissals();
    const dismissedPairs = new Set(dismissals.map((d) => dismissalKey(d.productId, d.shopId)));
    const data = await getCompetitorPriceData({ limit: 5, stage: "undercut", dismissedPairs });
    const top5: PulseUndercut[] = [];
    for (const r of data.rows) {
      if (r.ourPrice == null || r.lowestPrice == null || r.ourPrice <= r.lowestPrice) continue;
      top5.push({
        productId: r.productId,
        productName: r.productName,
        productSku: r.productSku,
        ourPrice: r.ourPrice,
        lowestPrice: r.lowestPrice,
        lowestShopName: r.lowestShopName,
        diff: r.ourPrice - r.lowestPrice,
      });
    }
    return { tracked: data.total, undercutCount: data.undercut, top5, lastScrapeDate: data.anchorDate };
  } catch {
    return EMPTY;
  }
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
