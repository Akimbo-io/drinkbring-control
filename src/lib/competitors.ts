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
  ourPrice: number | null;
  lowestPrice: number | null;
  lowestShopId: string | null;
  lowestShopName: string | null;
  lowestShopUrl: string | null;       // competitor product page for the lowest offer
  matchConfidence: number | null;     // 0..1 — how sure we are it's the same SKU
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

export async function getCompetitorShops(): Promise<CompetitorShop[]> {
  const sb = await client();
  if (!sb) return [];
  const { data, error } = await sb
    .from("competitor_shops")
    .select("id, name, domain, url, active")
    .order("name", { ascending: true });
  if (error) return [];
  return (data ?? []) as CompetitorShop[];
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
  productUrl: string | null;
  ourPrice: number;
  compPrice: number;        // EUR-normalized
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
      `id, name, price, url,
       competitor_prices_latest!inner (
         shop_id, price, currency, url, match_confidence,
         competitor_shops ( name )
       )`,
    );
  if (error || !data) return [];

  type Row = {
    id: number;
    name: string;
    price: number | null;
    url: string | null;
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
        productUrl: p.url,
        ourPrice: our,
        compPrice: comp,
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

/**
 * Latest-day price comparison rows. Joins competitor_prices_latest with
 * products and ranks our price against each product's competitor set.
 */
export async function getCompetitorPriceRows(
  opts: { limit?: number } = {},
): Promise<CompetitorPriceRow[]> {
  const sb = await client();
  if (!sb) return [];
  const limit = opts.limit ?? 50;

  // Read products whose competitor_prices_latest has at least one row, joined.
  // PostgREST: select with embedded resource.
  const { data, error } = await sb
    .from("products")
    .select(
      `id, name, sku, price, url, cloudcart_id,
       competitor_prices_latest!inner (
         shop_id, price, currency, url, match_confidence, scrape_date,
         competitor_shops ( name )
       )`,
    )
    .limit(limit);
  if (error || !data) return [];

  type ProductRow = {
    id: number;
    name: string;
    sku: string | null;
    price: number | null;
    url: string | null;
    cloudcart_id: number | null;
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
  const products = data as unknown as ProductRow[];

  // History for 7d/30d movement, anchored on the newest scrape date present
  // (so a missed cron day doesn't silently shift the comparison window).
  const productIds = products.map((p) => p.id);
  let anchorDate: string | null = null;
  for (const p of products) {
    for (const c of p.competitor_prices_latest) {
      if (c.scrape_date && (!anchorDate || c.scrape_date > anchorDate)) {
        anchorDate = c.scrape_date;
      }
    }
  }
  const history =
    productIds.length > 0 && anchorDate
      ? await fetchPriceHistory(sb, productIds, shiftDate(anchorDate, 31))
      : [];
  const historyByProduct = new Map<number, HistoryRow[]>();
  for (const h of history) {
    const list = historyByProduct.get(h.product_id);
    if (list) list.push(h);
    else historyByProduct.set(h.product_id, [h]);
  }

  const rows: CompetitorPriceRow[] = [];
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
    const productHistory = historyByProduct.get(p.id) ?? [];
    const trend7d = anchorDate
      ? makeTrend(lowest.price, lowestAsOf(productHistory, shiftDate(anchorDate, 7)))
      : null;
    const trend30d = anchorDate
      ? makeTrend(lowest.price, lowestAsOf(productHistory, shiftDate(anchorDate, 30)))
      : null;
    rows.push({
      productId: p.id,
      cloudcartId: p.cloudcart_id,
      productName: p.name,
      productSku: p.sku,
      productUrl: p.url,
      ourPrice,
      lowestPrice: lowest.price,
      lowestShopId: lowest.shop_id,
      lowestShopName: lowest.competitor_shops?.name ?? lowest.shop_id,
      lowestShopUrl: lowest.url,
      matchConfidence: lowest.match_confidence,
      ourRank,
      totalShops,
      marketAvg,
      marketMax,
      trend7d,
      trend30d,
    });
  }
  return rows;
}
