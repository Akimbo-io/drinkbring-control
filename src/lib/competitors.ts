/**
 * Competitor data loaders. Reads from Supabase when configured; otherwise
 * returns empty results so the page renders an empty state.
 */
import { getSupabaseServerClient } from "@/lib/supabase/server";

export type CompetitorShop = {
  id: string;
  name: string;
  domain: string;
  url: string | null;
  active: boolean;
  /** True when this shop has rows in competitor_prices for the latest scrape date. */
  scraped: boolean;
};

/** Market-lowest movement vs a snapshot N days back. null = not enough history. */
export type PriceTrend = {
  from: number;   // market-lowest as of the reference date
  delta: number;  // now - from (EUR)
  pct: number;    // delta / from * 100
} | null;

/** Statutory BGN→EUR rate (fixed by law at the 2026 euro switch). */
const BGN_PER_EUR = 1.95583;

/**
 * All comparison math runs in EUR (our CloudCart catalog's currency).
 * History rows written before the EUR migration — or by not-yet-redeployed
 * cron code — are tagged BGN; normalize them on read so a straggler row can
 * never skew stats by the 1.96 factor again.
 */
function toEur(price: number | null, currency: string | null): number | null {
  if (price == null) return null;
  if (currency === "BGN") return Math.round((price / BGN_PER_EUR) * 100) / 100;
  return price;
}

export type CompetitorPriceRow = {
  productId: number;
  cloudcartId: number | null;        // live CloudCart product id (for price PATCH)
  productName: string;
  productSku: string | null;
  productUrl: string | null;          // our drinkbring.com page
  productImage: string | null;        // our catalog product photo (CloudCart), for the row thumbnail
  ourPrice: number | null;
  lowestPrice: number | null;
  lowestShopId: string | null;
  lowestShopName: string | null;
  lowestShopUrl: string | null;       // competitor product page for the lowest offer
  matchConfidence: number | null;     // 0..1 — how sure we are it's the same SKU
  // Cheapest offer that passes the outlier quarantine (price/ourPrice > 0.5)
  // AND is not a dismissed pair (db/030). Suggestions must use these, never
  // the raw lowest: an offer at ≤ half our price is almost always a different
  // volume (a 50ml mini) or a wrong price, and those pairs are already
  // surfaced for review by getPriceOutliers.
  credibleLowestPrice: number | null;
  credibleLowestShopId: string | null;
  credibleLowestShopName: string | null;
  credibleLowestShopUrl: string | null;  // competitor listing for the credible offer
  credibleLowestConfidence: number | null;
  ourRank: number;
  totalShops: number;
  marketAvg: number | null;           // average across latest competitor offers
  marketMax: number | null;           // highest latest competitor offer
  trend7d: PriceTrend;                // market-lowest movement over ~7 days
  trend30d: PriceTrend;               // market-lowest movement over ~30 days
};

async function client() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  try {
    return await getSupabaseServerClient();
  } catch {
    return null;
  }
}

/** Canonical key for a dismissed (product, shop) pair. */
export function dismissalKey(productId: number, shopId: string): string {
  return `${productId}:${shopId}`;
}

/** A persisted "Отхвърли" on a price suggestion (db/030), for the hidden list. */
export type PriceDismissal = {
  productId: number;
  shopId: string;
  shopName: string;
  productName: string;
  productUrl: string | null;
  dismissedAt: string; // ISO timestamp
  reason: string | null;
};

/**
 * Dismissed (product, shop) pairs, newest first. Defensive by design: while
 * db/030 isn't applied (missing relation) — or Supabase isn't configured —
 * this returns an empty set and the dismiss feature simply stays invisible.
 */
export async function getPriceDismissals(): Promise<PriceDismissal[]> {
  const sb = await client();
  if (!sb) return [];
  const { data, error } = await sb
    .from("price_suggestion_dismissals")
    .select(
      `product_id, shop_id, dismissed_at, reason,
       products ( name, url ),
       competitor_shops ( name )`,
    )
    .order("dismissed_at", { ascending: false });
  if (error || !data) return [];

  type Row = {
    product_id: number;
    shop_id: string;
    dismissed_at: string;
    reason: string | null;
    products: { name: string; url: string | null } | null;
    competitor_shops: { name: string } | null;
  };

  return (data as unknown as Row[]).map((r) => ({
    productId: r.product_id,
    shopId: r.shop_id,
    shopName: r.competitor_shops?.name ?? r.shop_id,
    productName: r.products?.name ?? `Продукт №${r.product_id}`,
    productUrl: r.products?.url ?? null,
    dismissedAt: r.dismissed_at,
    reason: r.reason,
  }));
}

export async function getCompetitorShops(): Promise<CompetitorShop[]> {
  const sb = await client();
  if (!sb) return [];

  // Find the most recent date any shop has prices, then mark which shops
  // actually have data on that date. active=true alone means nothing — shops
  // without an adapter have been active=true since the seed.
  const { data: latestRow } = await sb
    .from("competitor_prices")
    .select("scrape_date")
    .order("scrape_date", { ascending: false })
    .limit(1)
    .maybeSingle();

  const scrapedIds = new Set<string>();
  if (latestRow?.scrape_date) {
    const { data: hit } = await sb
      .from("competitor_prices")
      .select("shop_id")
      .eq("scrape_date", latestRow.scrape_date);
    for (const r of hit ?? []) scrapedIds.add(r.shop_id);
  }

  const { data, error } = await sb
    .from("competitor_shops")
    .select("id, name, domain, url, active")
    .order("name", { ascending: true });
  if (error) return [];
  return (data ?? []).map((s) => ({ ...s, scraped: scrapedIds.has(s.id) })) as CompetitorShop[];
}

type HistoryRow = {
  product_id: number;
  shop_id: string;
  scrape_date: string; // YYYY-MM-DD
  price: number | null; // EUR (normalized on fetch)
};

/** ISO date `days` before `isoDate` (both YYYY-MM-DD, UTC). */
function shiftDate(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/**
 * Price history for a set of products since `sinceDate`, paginated past
 * PostgREST's 1000-row cap. Used to compute 7d/30d market movement.
 */
async function fetchPriceHistory(
  sb: NonNullable<Awaited<ReturnType<typeof client>>>,
  productIds: number[],
  sinceDate: string,
): Promise<HistoryRow[]> {
  const out: HistoryRow[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await sb
      .from("competitor_prices")
      .select("product_id, shop_id, scrape_date, price, currency")
      .in("product_id", productIds)
      .gte("scrape_date", sinceDate)
      .order("scrape_date", { ascending: true })
      .range(from, from + page - 1);
    if (error || !data) break;
    for (const r of data as (HistoryRow & { currency: string | null })[]) {
      out.push({ ...r, price: toEur(r.price, r.currency) });
    }
    if (data.length < page) break;
  }
  return out;
}

/**
 * Market-lowest price for one product as of `targetDate`: latest observation
 * per shop on/before that date, then the minimum across shops.
 */
function lowestAsOf(rows: HistoryRow[], targetDate: string): number | null {
  const latestByShop = new Map<string, { date: string; price: number | null }>();
  for (const r of rows) {
    if (r.scrape_date > targetDate) continue;
    const prev = latestByShop.get(r.shop_id);
    if (!prev || r.scrape_date >= prev.date) {
      latestByShop.set(r.shop_id, { date: r.scrape_date, price: r.price });
    }
  }
  let min: number | null = null;
  for (const v of latestByShop.values()) {
    if (v.price != null && (min == null || v.price < min)) min = v.price;
  }
  return min;
}

function makeTrend(now: number | null, from: number | null): PriceTrend {
  if (now == null || from == null || from === 0) return null;
  const delta = now - from;
  return { from, delta, pct: (delta / from) * 100 };
}

export type PriceOutlier = {
  productId: number;
  productName: string;
  productSku: string | null;
  productUrl: string | null;
  productImage: string | null;
  ourPrice: number;
  compPrice: number;        // EUR-normalized
  shopId: string;           // for the quarantine "Пренебрегни" → dismiss API
  shopName: string;
  compUrl: string | null;
  matchConfidence: number | null;
  ratio: number;            // compPrice / ourPrice
  hint: string;             // likely cause, for the reviewer
};

// Same plausibility bounds as scripts/validate-matcher.mjs: a same-SKU pair
// rarely differs by more than 2× in either direction. Pairs outside the band
// are data-quality signals: wrong price on either side, a different volume,
// or (rarely, post-quality-pass) a wrong match.
const OUTLIER_HIGH = 2;
const OUTLIER_LOW = 0.5;

function outlierHint(ratio: number): string {
  if (ratio >= 1.86 && ratio <= 2.05) {
    return "точно ~1.96× — прилича на лв вместо € (грешна валута на единия ред)";
  }
  if (ratio >= OUTLIER_HIGH) {
    return "нашата цена изглежда твърде ниска — провери обем/цена в CloudCart";
  }
  return "конкурентската цена е подозрително ниска — провери дали е същият продукт/обем";
}

/**
 * Product–shop pairs whose latest price ratio falls outside the plausible
 * band. These surfaced 21 review-worthy rows after the matcher quality pass:
 * minis priced without volume in the name, suspicious our-side prices, and
 * the occasional residual mismatch. Sorted most-extreme first.
 */
export async function getPriceOutliers(): Promise<PriceOutlier[]> {
  const sb = await client();
  if (!sb) return [];
  const { data, error } = await sb
    .from("products")
    .select(
      `id, name, sku, price, url, image,
       competitor_prices_latest!inner (
         shop_id, price, currency, url, match_confidence,
         competitor_shops ( name )
       )`,
    );
  if (error || !data) return [];

  type Row = {
    id: number;
    name: string;
    sku: string | null;
    price: number | null;
    url: string | null;
    image: string | null;
    competitor_prices_latest: Array<{
      shop_id: string;
      price: number | null;
      currency: string | null;
      url: string | null;
      match_confidence: number | null;
      competitor_shops: { name: string } | null;
    }>;
  };

  const out: PriceOutlier[] = [];
  for (const p of data as unknown as Row[]) {
    const our = p.price;
    if (our == null || our <= 0) continue;
    for (const c of p.competitor_prices_latest) {
      const comp = toEur(c.price, c.currency);
      if (comp == null || comp <= 0) continue;
      const ratio = comp / our;
      if (ratio > OUTLIER_LOW && ratio < OUTLIER_HIGH) continue;
      out.push({
        productId: p.id,
        productName: p.name,
        productSku: p.sku,
        productUrl: p.url,
        productImage: p.image ?? null,
        ourPrice: our,
        compPrice: comp,
        shopId: c.shop_id,
        shopName: c.competitor_shops?.name ?? c.shop_id,
        compUrl: c.url,
        matchConfidence: c.match_confidence,
        ratio,
        hint: outlierHint(ratio),
      });
    }
  }
  out.sort(
    (a, b) => Math.max(b.ratio, 1 / b.ratio) - Math.max(a.ratio, 1 / a.ratio),
  );
  return out;
}

export type CompetitorPriceData = {
  /** The display window for the requested page, ordered by largest undercut first. */
  rows: CompetitorPriceRow[];
  /** Exact number of tracked products — `rows` is just one page. */
  total: number;
  /** Across ALL tracked products: how many the market currently undercuts. */
  undercut: number;
  /**
   * Across ALL tracked products: how many we sell at/below the market-lowest
   * (the complement of `undercut`). Kept for back-compat; `even` + `aboveStrict`
   * split this exactly for the ribbon's separate "Наравно" / "Над нас" cells.
   */
  above: number;
  /** Across ALL tracked products: how many sit exactly at the market-lowest. */
  even: number;
  /** Across ALL tracked products: how many we price strictly above the lowest. */
  aboveStrict: number;
  /**
   * Average (ourPrice − lowestPrice) over every comparable tracked product,
   * in EUR. Positive = on average we sit above the cheapest competitor.
   * Computed over the WHOLE set (not just the page) so the ribbon is exact.
   * null when no row has both prices.
   */
  avgDiff: number | null;
  /** 0-based offset of `rows` within the full ordered set (for the pager). */
  offset: number;
  /** Newest scrape_date present anywhere in the data ("последна проверка"). */
  anchorDate: string | null;
};

/**
 * Latest-day price comparison data. Joins competitor_prices_latest with
 * products and ranks our price against each product's competitor set.
 *
 * Honest totals: the FULL tracked set is fetched (paginated past PostgREST's
 * 1000-row cap) so KPIs count every pair, ordering is deterministic (largest
 * undercut first), and only the heavy 7d/30d history is restricted to the
 * displayed slice. A bare .limit(50) used to feed the KPIs an arbitrary 50
 * of ~850 pairs.
 */
export async function getCompetitorPriceData(
  opts: {
    limit?: number;
    /** 0-based offset into the ordered set — drives the numbered pager. */
    offset?: number;
    dismissedPairs?: ReadonlySet<string>;
  } = {},
): Promise<CompetitorPriceData> {
  const sb = await client();
  if (!sb)
    return {
      rows: [],
      total: 0,
      undercut: 0,
      above: 0,
      even: 0,
      aboveStrict: 0,
      avgDiff: null,
      offset: 0,
      anchorDate: null,
    };
  const limit = opts.limit ?? 50;
  const offset = Math.max(0, opts.offset ?? 0);
  // Dismissed (product, shop) pairs (db/030, keys via dismissalKey): the
  // operator marked these matches as wrong/intentional, so the suggestion
  // engine must skip them and fall through to the next credible competitor.
  // Display columns (lowest/avg/rank) still show the real market.
  const dismissedPairs = opts.dismissedPairs ?? new Set<string>();

  type ProductRow = {
    id: number;
    name: string;
    sku: string | null;
    price: number | null;
    url: string | null;
    cloudcart_id: number | null;
    image: string | null;
    competitor_prices_latest: Array<{
      shop_id: string;
      price: number | null;
      currency: string;
      url: string | null;
      match_confidence: number | null;
      scrape_date: string;
      competitor_shops: { name: string } | null;
    }>;
  };

  // Read ALL products whose competitor_prices_latest has at least one row,
  // joined (PostgREST embedded resource), paginated past the 1000-row cap.
  const products: ProductRow[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await sb
      .from("products")
      .select(
        `id, name, sku, price, url, cloudcart_id, image,
         competitor_prices_latest!inner (
           shop_id, price, currency, url, match_confidence, scrape_date,
           competitor_shops ( name )
         )`,
      )
      .order("id", { ascending: true })
      .range(from, from + page - 1);
    if (error || !data) break;
    products.push(...(data as unknown as ProductRow[]));
    if (data.length < page) break;
  }

  // Freshness anchor: the newest scrape date present in the whole set
  // (so a missed cron day doesn't silently shift the comparison window).
  let anchorDate: string | null = null;
  for (const p of products) {
    for (const c of p.competitor_prices_latest) {
      if (c.scrape_date && (!anchorDate || c.scrape_date > anchorDate)) {
        anchorDate = c.scrape_date;
      }
    }
  }

  const allRows: CompetitorPriceRow[] = [];
  for (const p of products) {
    const comps = p.competitor_prices_latest
      .map((c) => ({ ...c, price: toEur(c.price, c.currency) }))
      .filter((c) => c.price != null);
    if (comps.length === 0) continue;
    let lowest = comps[0];
    for (const c of comps) {
      if ((c.price ?? Infinity) < (lowest.price ?? Infinity)) lowest = c;
    }
    const ourPrice = p.price ?? null;

    // Outlier quarantine for the suggestion engine: skip offers at ≤ half our
    // price (same OUTLIER_LOW band as getPriceOutliers — those pairs land in
    // "За проверка"), skip pairs the operator dismissed ("Отхвърли", db/030),
    // and expose the cheapest credible offer separately.
    let credible: (typeof comps)[number] | null = null;
    if (ourPrice != null && ourPrice > 0) {
      for (const c of comps) {
        if (c.price == null || c.price <= 0) continue;
        if (c.price / ourPrice <= OUTLIER_LOW) continue;
        if (dismissedPairs.has(dismissalKey(p.id, c.shop_id))) continue;
        if (credible == null || c.price < (credible.price ?? Infinity)) {
          credible = c;
        }
      }
    }

    const allPrices = comps
      .map((c) => c.price)
      .filter((v): v is number => v != null);
    const totalShops = allPrices.length + (ourPrice != null ? 1 : 0);
    const ourRank =
      ourPrice == null ? totalShops : allPrices.filter((v) => v < ourPrice).length + 1;
    const marketAvg =
      allPrices.length > 0
        ? allPrices.reduce((a, b) => a + b, 0) / allPrices.length
        : null;
    const marketMax = allPrices.length > 0 ? Math.max(...allPrices) : null;
    allRows.push({
      productId: p.id,
      cloudcartId: p.cloudcart_id,
      productName: p.name,
      productSku: p.sku,
      productUrl: p.url,
      productImage: p.image ?? null,
      ourPrice,
      lowestPrice: lowest.price,
      lowestShopId: lowest.shop_id,
      lowestShopName: lowest.competitor_shops?.name ?? lowest.shop_id,
      lowestShopUrl: lowest.url,
      matchConfidence: lowest.match_confidence,
      credibleLowestPrice: credible?.price ?? null,
      credibleLowestShopId: credible?.shop_id ?? null,
      credibleLowestShopName: credible
        ? (credible.competitor_shops?.name ?? credible.shop_id)
        : null,
      credibleLowestShopUrl: credible?.url ?? null,
      credibleLowestConfidence: credible?.match_confidence ?? null,
      ourRank,
      totalShops,
      marketAvg,
      marketMax,
      trend7d: null,
      trend30d: null,
    });
  }

  const total = allRows.length;
  const undercut = allRows.filter(
    (r) =>
      r.ourPrice != null && r.lowestPrice != null && r.lowestPrice < r.ourPrice,
  ).length;
  const above = total - undercut;

  // Whole-set even/above split + average gap, using the SAME even predicate the
  // table renders (|our − lowest| < 0.005). Counting here keeps the ribbon
  // exact across all tracked products, not just the displayed page.
  let even = 0;
  let aboveStrict = 0;
  let diffSum = 0;
  let diffCount = 0;
  for (const r of allRows) {
    if (r.ourPrice == null || r.lowestPrice == null) continue;
    const d = r.ourPrice - r.lowestPrice;
    diffSum += d;
    diffCount += 1;
    if (Math.abs(d) < 0.005) even += 1;
    else if (d > 0) aboveStrict += 1;
  }
  const avgDiff = diffCount > 0 ? diffSum / diffCount : null;

  // Deterministic ordering: largest undercut (EUR) first, ties by product id.
  const undercutEur = (r: CompetitorPriceRow) =>
    r.ourPrice != null && r.lowestPrice != null
      ? r.ourPrice - r.lowestPrice
      : -Infinity;
  allRows.sort((a, b) => {
    const ua = undercutEur(a);
    const ub = undercutEur(b);
    if (ua !== ub) return ub - ua;
    return a.productId - b.productId;
  });
  // Clamp the page window so an out-of-range ?page never yields an empty view.
  const pageOffset = offset >= total ? Math.max(0, total - limit) : offset;
  const rows = allRows.slice(pageOffset, pageOffset + limit);

  // 7d/30d movement only for the displayed slice — history is the heavy part.
  if (rows.length > 0 && anchorDate) {
    const history = await fetchPriceHistory(
      sb,
      rows.map((r) => r.productId),
      shiftDate(anchorDate, 31),
    );
    const historyByProduct = new Map<number, HistoryRow[]>();
    for (const h of history) {
      const list = historyByProduct.get(h.product_id);
      if (list) list.push(h);
      else historyByProduct.set(h.product_id, [h]);
    }
    for (const r of rows) {
      const productHistory = historyByProduct.get(r.productId) ?? [];
      r.trend7d = makeTrend(
        r.lowestPrice,
        lowestAsOf(productHistory, shiftDate(anchorDate, 7)),
      );
      r.trend30d = makeTrend(
        r.lowestPrice,
        lowestAsOf(productHistory, shiftDate(anchorDate, 30)),
      );
    }
  }

  return {
    rows,
    total,
    undercut,
    above,
    even,
    aboveStrict,
    avgDiff,
    offset: pageOffset,
    anchorDate,
  };
}

/**
 * Back-compat row accessor (the dashboard overview reads a top-5 slice).
 * Prefer getCompetitorPriceData when totals/freshness are needed.
 */
export async function getCompetitorPriceRows(
  opts: { limit?: number } = {},
): Promise<CompetitorPriceRow[]> {
  return (await getCompetitorPriceData(opts)).rows;
}
