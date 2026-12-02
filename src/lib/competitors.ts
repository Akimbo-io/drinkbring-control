/**
 * Competitor data loaders. Reads from Supabase when configured; otherwise
 * returns empty results so the page renders an empty state.
 */
import { unstable_cache } from "next/cache";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  classifyStage,
  matchesStage,
  aboveOpportunityScore,
  type CompetitorStage,
} from "@/lib/competitor-stage";
import {
  parseSearchQuery,
  buildSearchHaystack,
  matchesSearch,
  volumeMlFromName,
  sizeRank,
} from "@/lib/competitor-search";
import { PRODUCT_DATE_SELECT, isRecentProduct } from "@/lib/product-window";
import { getProductWindowMonths } from "@/lib/product-window-settings";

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

/**
 * The import-fed reference source (db/053, Меди Трейд / VM Club monthly offer).
 * Its price is DISPLAYED first on /competitors (Frina's rule) but excluded from
 * every market stat (lowest/avg/max/rank/trend) and from price suggestions —
 * it is a reference price, not one of the retail competitors.
 */
export const MEDI_TREDI_SHOP_ID = "meditredi";

/**
 * Frina's guideline (2026-08-03): wine is out of the comparison entirely —
 * the agent kept comparing wines against champagnes, which are different
 * products. Champagne and the other sparklings STAY. Judged on OUR product's
 * category from the CloudCart mirror; unknown category never excludes.
 */
function isExcludedWineCategory(category: string | null): boolean {
  if (!category) return false;
  if (/шампанско|просеко|спуманте|пенлив|фризанте/i.test(category)) return false;
  return /вино|розе|порто и шери/i.test(category);
}

/** One competitor's latest offer for a product, for the "all prices" list. */
export type CompetitorOffer = {
  shopId: string;
  shopName: string;
  price: number;                      // EUR
  url: string | null;
  /** YYYY-MM-DD of the scrape this price comes from (the daily sync-all run). */
  scrapeDate: string;
  /** false = the shop shows it as sold out; such offers stay out of every stat. */
  inStock: boolean;
  matchConfidence: number | null;
  /** Меди Трейд reference price (shown first, never part of the market stats). */
  reference: boolean;
};

export type CompetitorPriceRow = {
  productId: number;
  cloudcartId: number | null;        // live CloudCart product id (for price PATCH)
  productName: string;
  productSku: string | null;
  productUrl: string | null;          // our drinkbring.com page
  productImage: string | null;        // our catalog product photo (CloudCart), for the row thumbnail
  // EFFECTIVE price — what a customer actually pays. Equals the storefront
  // discounted price when a promotion is live, else the regular price. ALL
  // comparison math (rank, undercut, market gap, suggestions) runs on this.
  ourPrice: number | null;
  ourRegularPrice: number | null;     // catalog regular price; struck-through in the UI when discounted
  ourDiscountActive: boolean;         // true when a live storefront promotion makes ourPrice < ourRegularPrice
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
  // Меди Трейд (VM Club) reference offer — shown FIRST on /competitors
  // (Frina's rule), excluded from all market stats and suggestions.
  mediTrediPrice: number | null;
  mediTrediUrl: string | null;
  mediTrediConfidence: number | null;
  /** Rank in Frina's priority list (competitor_priority_products, db/053);
   *  null = not pinned. Pinned rows sort before everything else. */
  priorityRank: number | null;
  ourRank: number;
  totalShops: number;
  marketAvg: number | null;           // average across latest competitor offers
  marketMax: number | null;           // highest latest competitor offer
  trend7d: PriceTrend;                // market-lowest movement over ~7 days
  trend30d: PriceTrend;               // market-lowest movement over ~30 days
  /** Every competitor's latest offer (Меди Трейд first, then cheapest first,
   *  sold-out last). Wrong matches and retired shops are left out. */
  offers: CompetitorOffer[];
};

async function client() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  try {
    return await getSupabaseServerClient();
  } catch {
    return null;
  }
}

// ── Cached heavy fetch (shared by the comparison table + the outlier scan) ───
//
// The products⋈competitor_prices_latest join is THE expensive query on this
// page, and it is byte-identical across the four stage tabs and across users
// (only the in-memory filter/sort/slice differs by stage). Caching it once means
// switching tabs no longer re-queries Supabase: the second tab onward is a cache
// hit. getCompetitorPriceData and getPriceOutliers share the one cached fetch,
// which also kills the duplicate full scan getPriceOutliers used to run.

/** Superset row for the join, shared by every competitor loader. */
type RawCompetitorProduct = {
  id: number;
  name: string;
  sku: string | null;
  price: number | null;
  url: string | null;
  cloudcart_id: number | null;
  image: string | null;
  // Storefront state from sync (cloudcart.ts toProductRow): "InStock" |
  // "OutOfStock" | "Discontinued". "OutOfStock" means active:"no"/draft — the
  // product is switched off and its public page 404s. "Discontinued" (is_hidden)
  // is only hidden from browse; the direct product page still resolves (200).
  availability: string | null;
  // CloudCart mirror category — drives the wine exclusion (db/053 era rule).
  category: string | null;
  // Variant stock from the nightly sync (db/053). <= 0 = storefront shows
  // "изчерпан". NULL = unknown → fail-open, the product stays compared.
  stock_qty: number | null;
  // CloudCart last-change dates (cloudcart_raw, db/013) for the recent-product
  // window (src/lib/product-window.ts). NULL = unknown → fail-open, stays.
  date_modified: string | null;
  date_added: string | null;
  competitor_prices_latest: Array<{
    shop_id: string;
    price: number | null;
    currency: string;
    url: string | null;
    match_confidence: number | null;
    scrape_date: string;
    in_stock: boolean | null;
    competitor_shops: { name: string; active: boolean | null } | null;
  }>;
};

/** Cache tag a successful scrape busts so a fresh snapshot appears. Imported by
 *  the cron + on-demand refresh routes so they all agree on the string. */
export const COMPETITOR_PRICES_TAG = "competitor-prices";

/** The heavy paginated read. Pure: takes a client, returns plain rows (safe to
 *  cache and to reuse across loaders). */
async function fetchCompetitorProducts(
  sb: NonNullable<Awaited<ReturnType<typeof client>>>,
): Promise<RawCompetitorProduct[]> {
  const products: RawCompetitorProduct[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await sb
      .from("products")
      .select(
        `id, name, sku, price, url, cloudcart_id, image, availability, category, stock_qty,
         ${PRODUCT_DATE_SELECT},
         competitor_prices_latest!inner (
           shop_id, price, currency, url, match_confidence, scrape_date, in_stock,
           competitor_shops ( name, active )
         )`,
      )
      .order("id", { ascending: true })
      .range(from, from + page - 1);
    if (error || !data) break;
    products.push(...(data as unknown as RawCompetitorProduct[]));
    if (data.length < page) break;
  }
  return products;
}

/**
 * Cross-request cache of the whole competitor dataset. unstable_cache forbids
 * cookies(), so this uses the cookie-free admin client (service role; these
 * tables are read-only and non-personal, so it reads exactly what anon would).
 * Busted by revalidateTag(COMPETITOR_PRICES_TAG) after a successful scrape; the
 * 24h revalidate is only a backstop.
 */
const getCachedCompetitorProducts = unstable_cache(
  async (): Promise<RawCompetitorProduct[]> => {
    const sb = getSupabaseAdminClient();
    if (!sb) return [];
    return fetchCompetitorProducts(
      sb as unknown as NonNullable<Awaited<ReturnType<typeof client>>>,
    );
  },
  // v4: + category, stock_qty, competitor_shops.active in the row shape (db/053).
  // v5: + date_modified / date_added for the recent-product window.
  ["competitor-products-raw-v5"],
  { tags: [COMPETITOR_PRICES_TAG], revalidate: 60 * 60 * 24 },
);

/** Raw products for the comparison. Uses the cross-request cache in prod (the
 *  service-role key is present); falls back to the cookie client UNCACHED for
 *  local/demo so the page still renders without the service key. */
async function getCompetitorProducts(): Promise<RawCompetitorProduct[]> {
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) return getCachedCompetitorProducts();
  const sb = await client();
  return sb ? fetchCompetitorProducts(sb) : [];
}

/**
 * products.id → effective (discounted) price, ONLY for products with a live
 * storefront promotion (db/037, populated by the discount-sync cron). The
 * comparison uses this as "our price" so a discounted SKU is judged at what it
 * actually sells for.
 *
 * Defensive: while db/037 isn't applied the column is missing and the query
 * errors — return an empty map so the comparison cleanly falls back to the
 * regular price and the feature simply stays inert.
 */
async function fetchDiscountMap(
  sb: NonNullable<Awaited<ReturnType<typeof client>>>,
): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await sb
      .from("products")
      .select("id, discount_price")
      .not("discount_price", "is", null)
      .order("id", { ascending: true })
      .range(from, from + page - 1);
    if (error || !data) break; // missing column / no rows → inert
    for (const r of data as Array<{ id: number; discount_price: number | null }>) {
      if (r.discount_price != null) out.set(r.id, Number(r.discount_price));
    }
    if (data.length < page) break;
  }
  return out;
}

/** Effective (what-you-pay) price for a product: discount when it's a real
 *  promotion (0 < discount < regular), else the regular price. */
function effectivePrice(
  regular: number | null,
  discount: number | undefined,
): { price: number | null; regular: number | null; discounted: boolean } {
  const isDiscount =
    discount != null && discount > 0 && regular != null && discount < regular;
  return {
    price: isDiscount ? discount! : regular,
    regular,
    discounted: isDiscount,
  };
}

/**
 * product_id → rank from Frina's priority list (competitor_priority_products,
 * db/053). Defensive: missing table or no Supabase → empty map, pinning inert.
 */
async function fetchPriorityRanks(
  sb: NonNullable<Awaited<ReturnType<typeof client>>>,
): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  const { data, error } = await sb
    .from("competitor_priority_products")
    .select("product_id, rank");
  if (error || !data) return out;
  for (const r of data as Array<{ product_id: number; rank: number }>) {
    out.set(r.product_id, r.rank);
  }
  return out;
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
  /**
   * "skip" = hide from the suggestion engine only (db/030 — intentional price,
   * different volume). "wrong_match" = a real match rejection (db/034): scrubbed
   * from the whole comparison and never re-matched. Defaults to "skip" so rows
   * written before db/034 keep their old meaning.
   */
  kind: "skip" | "wrong_match";
};

/**
 * Dismissed (product, shop) pairs, newest first. Defensive by design: while
 * db/030 isn't applied (missing relation) — or Supabase isn't configured —
 * this returns an empty set and the dismiss feature simply stays invisible.
 */
export async function getPriceDismissals(): Promise<PriceDismissal[]> {
  const sb = await client();
  if (!sb) return [];

  const relations = `products ( name, url ), competitor_shops ( name )`;
  const baseCols = `product_id, shop_id, dismissed_at, reason`;

  // db/030 may be live while db/034 (the `kind` column) is not yet applied.
  // Try with `kind`; on the missing-column error fall back to the db/030 shape
  // so an unapplied 034 can never wipe the existing "Скрити предложения" list.
  let hasKind = true;
  let res = await sb
    .from("price_suggestion_dismissals")
    .select(`${baseCols}, kind, ${relations}`)
    .order("dismissed_at", { ascending: false });
  if (res.error) {
    hasKind = false;
    // The fallback omits `kind`, so its row shape differs — cast back to the
    // first response's type; we read everything through the `Row` cast anyway.
    res = (await sb
      .from("price_suggestion_dismissals")
      .select(`${baseCols}, ${relations}`)
      .order("dismissed_at", { ascending: false })) as typeof res;
  }
  const { data, error } = res;
  if (error || !data) return [];

  type Row = {
    product_id: number;
    shop_id: string;
    dismissed_at: string;
    reason: string | null;
    kind?: string | null;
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
    kind: hasKind && r.kind === "wrong_match" ? "wrong_match" : "skip",
  }));
}

/**
 * (product, shop) pairs the operator flagged as a WRONG MATCH (db/034, keys via
 * dismissalKey). Unlike a plain skip, these are scrubbed from the ENTIRE
 * comparison — display columns and the suggestion engine alike — because the
 * competitor listing isn't the same product at all.
 *
 * Defensive: while db/034 isn't applied the `kind` column is missing and the
 * query errors — return an empty set so the feature simply stays inert.
 */
export async function getWrongMatchKeys(
  sb: NonNullable<Awaited<ReturnType<typeof client>>>,
): Promise<Set<string>> {
  const { data, error } = await sb
    .from("price_suggestion_dismissals")
    .select("product_id, shop_id")
    .eq("kind", "wrong_match");
  if (error || !data) return new Set();
  return new Set(
    (data as Array<{ product_id: number; shop_id: string }>).map((r) =>
      dismissalKey(r.product_id, r.shop_id),
    ),
  );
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

  // Only the active roster: retired shops (defunct domains, no live store) are
  // flagged active=false so they stop showing as permanently "red" here.
  const { data, error } = await sb
    .from("competitor_shops")
    .select("id, name, domain, url, active")
    .eq("active", true)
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
  // Reuse the SHARED cached snapshot instead of a second full scan of the same
  // join (this used to double the heaviest query on every render).
  const products = await getCompetitorProducts();
  if (products.length === 0) return [];
  // Wrong-match (db/034) and live discounts (db/037) are read per request (cheap)
  // so a freshly confirmed mismatch drops out of the review strip immediately and
  // the effective price reflects live promotions.
  const sb = await client();
  const [wrongMatch, discountMap] = sb
    ? await Promise.all([getWrongMatchKeys(sb), fetchDiscountMap(sb)])
    : [new Set<string>(), new Map<number, number>()];
  // Recent-product window (owner setting, Настройки → Ботове).
  const windowMonths = await getProductWindowMonths();

  const out: PriceOutlier[] = [];
  for (const p of products) {
    // Same as the comparison: switched-off products (active:"no") have no live
    // storefront page (their links 404), so keep them out of the review strip
    // too. "Discontinued" (is_hidden) pages still resolve, so they stay.
    if (p.availability === "OutOfStock") continue;
    // Storefront "изчерпан" (variant stock 0) and wine leave the review strip
    // for the same reason they leave the comparison (db/053 rules).
    if (p.stock_qty != null && p.stock_qty <= 0) continue;
    // Old, untouched product (not changed in the window, not in stock): the
    // bots don't process it (src/lib/product-window.ts).
    if (!isRecentProduct(p, { months: windowMonths })) continue;
    if (isExcludedWineCategory(p.category)) continue;
    // Judge the outlier ratio on the effective (discounted) price too.
    const our = effectivePrice(p.price, discountMap.get(p.id)).price;
    if (our == null || our <= 0) continue;
    for (const c of p.competitor_prices_latest) {
      if (wrongMatch.has(dismissalKey(p.id, c.shop_id))) continue;
      // Out-of-stock listings never belong in the outlier review either.
      if (c.in_stock === false) continue;
      // Retired shops (active=false in competitor_shops) and the Меди Трейд
      // reference price are out of the market — no point reviewing them.
      if (c.shop_id === MEDI_TREDI_SHOP_ID) continue;
      if (c.competitor_shops?.active === false) continue;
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
  /**
   * Across ALL tracked products: how many we price strictly BELOW the cheapest
   * competitor — i.e. nobody beats us, so there's room to raise. This is the
   * "Над нас" (competitors above us) tab/cell. Named `aboveStrict` for history.
   */
  aboveStrict: number;
  /**
   * Average (ourPrice − lowestPrice) over every comparable tracked product,
   * in EUR. Positive = on average we sit above the cheapest competitor.
   * Computed over the WHOLE set (not just the page) so the ribbon is exact.
   * null when no row has both prices.
   */
  avgDiff: number | null;
  /**
   * Number of rows in the ACTIVE stage (the pager windows this, not `total`).
   * Equals `total` when stage is "all". Lets "Над нас"/"Наравно" page through
   * only their own rows.
   */
  filteredTotal: number;
  /** 0-based offset of `rows` within the filtered (stage) set (for the pager). */
  offset: number;
  /**
   * The active product search as typed (cleaned), or null. While set, `rows`,
   * `filteredTotal` and `offset` cover the matches across ALL stages (the stage
   * tab is ignored); the ribbon counts above stay whole-set.
   */
  search: string | null;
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
    /** Active stage tab — filters the WHOLE set before paginating. */
    stage?: CompetitorStage;
    dismissedPairs?: ReadonlySet<string>;
    /** Product search (?q=): name or Код/SKU, across ALL stages. */
    q?: string | null;
  } = {},
): Promise<CompetitorPriceData> {
  const limit = opts.limit ?? 50;
  const offset = Math.max(0, opts.offset ?? 0);
  const stage = opts.stage ?? "all";
  // A real search (not blank) overrides the stage tab: it looks everywhere.
  const search = parseSearchQuery(opts.q);
  // Skip-dismissed (product, shop) pairs (db/030, keys via dismissalKey): the
  // operator marked these as intentional (higher price / different volume), so
  // the suggestion engine must skip them and fall through to the next credible
  // competitor. Display columns (lowest/avg/rank) STILL show the real market.
  const dismissedPairs = opts.dismissedPairs ?? new Set<string>();

  // THE heavy read, cached + shared across the four tabs and all users
  // (getCachedCompetitorProducts); every tab switch after the first is a cache hit.
  const products = await getCompetitorProducts();
  if (products.length === 0)
    return {
      rows: [],
      total: 0,
      undercut: 0,
      above: 0,
      even: 0,
      aboveStrict: 0,
      avgDiff: null,
      filteredTotal: 0,
      offset: 0,
      search: search?.display ?? null,
      anchorDate: null,
    };

  // Wrong-match pairs (db/034) and live promotions (db/037) are read per request
  // (both cheap) and applied OUTSIDE the cache, so a freshly flagged mismatch or a
  // new discount shows up immediately, without waiting for the snapshot to bust.
  const sb = await client();
  const [wrongMatch, discountMap, priorityRanks] = sb
    ? await Promise.all([
        getWrongMatchKeys(sb),
        fetchDiscountMap(sb),
        fetchPriorityRanks(sb),
      ])
    : [new Set<string>(), new Map<number, number>(), new Map<number, number>()];
  // Recent-product window (owner setting, Настройки → Ботове).
  const windowMonths = await getProductWindowMonths();

  // Freshness anchor: the newest scrape date present in the whole set
  // (so a missed cron day doesn't silently shift the comparison window).
  // Same pass collects retired shops (active=false) so the trend history can
  // skip their rows too, not just the latest-day display.
  let anchorDate: string | null = null;
  const inactiveShops = new Set<string>();
  for (const p of products) {
    for (const c of p.competitor_prices_latest) {
      if (c.scrape_date && (!anchorDate || c.scrape_date > anchorDate)) {
        anchorDate = c.scrape_date;
      }
      if (c.competitor_shops?.active === false) inactiveShops.add(c.shop_id);
    }
  }

  const allRows: CompetitorPriceRow[] = [];
  for (const p of products) {
    // Skip switched-off products. CloudCart still returns deactivated products
    // over the API (active:"no" / draft, not yet deleted), so the sync ingests
    // them and mints a /product/<handle> URL the public site 404s on. They
    // aren't actionable here either (you can't re-price something off the
    // shelf), so they don't belong in the monitor. "Discontinued" (is_hidden)
    // is NOT skipped — those pages still resolve (200), only hidden from browse.
    if (p.availability === "OutOfStock") continue;
    // Storefront "изчерпан" (variant stock 0, db/053): not a sellable offer,
    // so it isn't a comparable one either (Frina's rule — sold-out on EITHER
    // side leaves the comparison). NULL = unknown → fail-open, stays counted.
    // This is also how discontinued-forever bottles clean themselves up.
    if (p.stock_qty != null && p.stock_qty <= 0) continue;
    // Recent-product window (client rule 2026-10-28): a product not changed in
    // the last 24 months and not in stock gets no comparison and no price
    // suggestion. Stock > 0 always stays (isRecentProduct).
    if (!isRecentProduct(p, { months: windowMonths })) continue;
    // Wine is out of the comparison; champagne and sparklings stay (Frina).
    if (isExcludedWineCategory(p.category)) continue;
    const comps = p.competitor_prices_latest
      .map((c) => ({ ...c, price: toEur(c.price, c.currency) }))
      .filter((c) => c.price != null)
      // Out-of-stock competitor listings are not real offers: exclude them from
      // lowest / avg / max / rank / suggestions. Fail-open (null stays counted).
      .filter((c) => c.in_stock !== false)
      // Offers from retired shops (active=false in competitor_shops) leave the
      // comparison immediately instead of aging out of the 7-day window.
      // (Ноков и Син was retired this way by db/053 and re-activated by db/058.)
      .filter((c) => c.competitor_shops?.active !== false)
      // Drop wrong-match offers outright (db/034): a listing that isn't this
      // product must not pollute the lowest price, market avg/max, our rank,
      // the trend, or the KPI ribbon — not only the suggestion.
      .filter((c) => !wrongMatch.has(dismissalKey(p.id, c.shop_id)));

    // Меди Трейд (db/053) is a REFERENCE source: displayed first in the UI,
    // excluded from lowest/avg/max/rank/trend and from suggestions.
    const mtOffer = comps.find((c) => c.shop_id === MEDI_TREDI_SHOP_ID) ?? null;
    const marketComps = comps.filter((c) => c.shop_id !== MEDI_TREDI_SHOP_ID);
    if (marketComps.length === 0 && mtOffer == null) continue;

    let lowest: (typeof marketComps)[number] | null = null;
    for (const c of marketComps) {
      if (lowest == null || (c.price ?? Infinity) < (lowest.price ?? Infinity)) {
        lowest = c;
      }
    }
    // "Our price" for ALL comparison math is the EFFECTIVE price: the storefront
    // discounted price when a promotion is live, else the regular price.
    const eff = effectivePrice(p.price ?? null, discountMap.get(p.id));
    const ourPrice = eff.price;

    // Outlier quarantine for the suggestion engine: skip offers at ≤ half our
    // price (same OUTLIER_LOW band as getPriceOutliers — those pairs land in
    // "За проверка"), skip pairs the operator dismissed ("Отхвърли", db/030),
    // and expose the cheapest credible offer separately.
    let credible: (typeof marketComps)[number] | null = null;
    if (ourPrice != null && ourPrice > 0) {
      for (const c of marketComps) {
        if (c.price == null || c.price <= 0) continue;
        if (c.price / ourPrice <= OUTLIER_LOW) continue;
        if (dismissedPairs.has(dismissalKey(p.id, c.shop_id))) continue;
        if (credible == null || c.price < (credible.price ?? Infinity)) {
          credible = c;
        }
      }
    }

    const allPrices = marketComps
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

    // Every shop's latest offer for the "all prices" list, sold-out ones
    // included (flagged) so the operator sees the full picture. Wrong matches
    // and retired shops stay out, exactly as in the stats above.
    const offers: CompetitorOffer[] = [];
    for (const c of p.competitor_prices_latest) {
      const price = toEur(c.price, c.currency);
      if (price == null) continue;
      if (c.competitor_shops?.active === false) continue;
      if (wrongMatch.has(dismissalKey(p.id, c.shop_id))) continue;
      offers.push({
        shopId: c.shop_id,
        shopName: c.competitor_shops?.name ?? c.shop_id,
        price,
        url: c.url,
        scrapeDate: c.scrape_date,
        inStock: c.in_stock !== false,
        matchConfidence: c.match_confidence,
        reference: c.shop_id === MEDI_TREDI_SHOP_ID,
      });
    }
    offers.sort(
      (a, b) =>
        Number(b.reference) - Number(a.reference) ||
        Number(b.inStock) - Number(a.inStock) ||
        a.price - b.price,
    );

    allRows.push({
      productId: p.id,
      cloudcartId: p.cloudcart_id,
      productName: p.name,
      productSku: p.sku,
      productUrl: p.url,
      productImage: p.image ?? null,
      ourPrice,
      ourRegularPrice: eff.regular,
      ourDiscountActive: eff.discounted,
      lowestPrice: lowest?.price ?? null,
      lowestShopId: lowest?.shop_id ?? null,
      lowestShopName: lowest ? (lowest.competitor_shops?.name ?? lowest.shop_id) : null,
      lowestShopUrl: lowest?.url ?? null,
      matchConfidence: lowest?.match_confidence ?? null,
      credibleLowestPrice: credible?.price ?? null,
      credibleLowestShopId: credible?.shop_id ?? null,
      credibleLowestShopName: credible
        ? (credible.competitor_shops?.name ?? credible.shop_id)
        : null,
      credibleLowestShopUrl: credible?.url ?? null,
      credibleLowestConfidence: credible?.match_confidence ?? null,
      mediTrediPrice: mtOffer?.price ?? null,
      mediTrediUrl: mtOffer?.url ?? null,
      mediTrediConfidence: mtOffer?.match_confidence ?? null,
      priorityRank: priorityRanks.get(p.id) ?? null,
      ourRank,
      totalShops,
      marketAvg,
      marketMax,
      trend7d: null,
      trend30d: null,
      offers,
    });
  }

  const total = allRows.length;

  // Whole-set stage split + average gap, via the SHARED classifier so the tab
  // counts, the table filter, and the pager total can never disagree again.
  // "undercut" = под нас (we're dearer), "even" = same, "above" = над нас
  // (we're cheaper than every rival → room to raise). A clean partition of the
  // comparable rows, counted across ALL tracked products so the ribbon is exact.
  let undercut = 0;
  let even = 0;
  let aboveStrict = 0;
  let diffSum = 0;
  let diffCount = 0;
  for (const r of allRows) {
    const s = classifyStage(r.ourPrice, r.lowestPrice);
    if (s == null) continue;
    diffSum += r.ourPrice! - r.lowestPrice!;
    diffCount += 1;
    if (s === "undercut") undercut += 1;
    else if (s === "even") even += 1;
    else aboveStrict += 1;
  }
  const above = total - undercut;
  const avgDiff = diffCount > 0 ? diffSum / diffCount : null;

  // Stage filter the WHOLE set BEFORE paginating, so a tab like "Над нас" or
  // "Наравно" shows its real rows from anywhere in the set — not just whatever
  // landed on page 1 of the ordered list. (The old client filter only re-sliced
  // the loaded page, so those tabs looked empty even with a count.)
  //
  // A product search replaces the stage filter: it scans the WHOLE set (every
  // stage) by name and Код/SKU, so a bottle is found wherever it sits. This runs
  // in memory over the cached snapshot (~3,000 rows), so it needs no DB index.
  const stageRows = search
    ? allRows.filter((r) =>
        matchesSearch(
          buildSearchHaystack(r.productName, r.productSku, r.cloudcartId),
          search,
        ),
      )
    : allRows.filter((r) => matchesStage(stage, r.ourPrice, r.lowestPrice));

  // Stage-aware ordering, so page 1 always leads with what matters for the tab:
  //  - "Над нас" (room to raise): the best repricing opportunities first — a
  //    quality-weighted blend of headroom × match confidence — NOT 100%-certain
  //    rows that sit a cent under the market, nor implausible volume mismatches.
  //  - every other tab: most reliable matches first, then largest undercut (EUR).
  const undercutEur = (r: CompetitorPriceRow) =>
    r.ourPrice != null && r.lowestPrice != null
      ? r.ourPrice - r.lowestPrice
      : -Infinity;
  const conf = (r: CompetitorPriceRow) => r.matchConfidence ?? -1;
  // Frina's priority products pin to the very top of EVERY stage, in her
  // list's order; everything else keeps the stage-appropriate ordering.
  const prio = (r: CompetitorPriceRow) => r.priorityRank ?? Number.POSITIVE_INFINITY;
  // Search results: full-size bottles before miniatures/samples (PR #46's rule,
  // so a 50 ml mini never leads a "chivas 18" search), then the normal order.
  const mini = new Map<number, number>();
  if (search) {
    for (const r of stageRows) {
      mini.set(r.productId, sizeRank(volumeMlFromName(r.productName)));
    }
  }
  const miniRank = (r: CompetitorPriceRow) => mini.get(r.productId) ?? 0;
  if (stage === "above" && !search) {
    stageRows.sort((a, b) => {
      if (prio(a) !== prio(b)) return prio(a) - prio(b);
      const sa = aboveOpportunityScore(a.ourPrice, a.lowestPrice, a.matchConfidence);
      const sb = aboveOpportunityScore(b.ourPrice, b.lowestPrice, b.matchConfidence);
      if (sa !== sb) return sb - sa;
      if (conf(a) !== conf(b)) return conf(b) - conf(a);
      return a.productId - b.productId;
    });
  } else {
    stageRows.sort((a, b) => {
      if (miniRank(a) !== miniRank(b)) return miniRank(a) - miniRank(b);
      if (prio(a) !== prio(b)) return prio(a) - prio(b);
      if (conf(a) !== conf(b)) return conf(b) - conf(a);
      const ua = undercutEur(a);
      const ub = undercutEur(b);
      if (ua !== ub) return ub - ua;
      return a.productId - b.productId;
    });
  }

  const filteredTotal = stageRows.length;
  // Clamp the page window so an out-of-range ?page never yields an empty view.
  const pageOffset =
    offset >= filteredTotal ? Math.max(0, filteredTotal - limit) : offset;
  const rows = stageRows.slice(pageOffset, pageOffset + limit);

  // 7d/30d movement only for the displayed slice — history is the heavy part.
  if (rows.length > 0 && anchorDate && sb) {
    const history = await fetchPriceHistory(
      sb,
      rows.map((r) => r.productId),
      shiftDate(anchorDate, 31),
    );
    const historyByProduct = new Map<number, HistoryRow[]>();
    for (const h of history) {
      // Wrong-match offers must not skew the trend's historical "from" lowest
      // either — keep them out of the 7d/30d window as well (db/034).
      if (wrongMatch.has(dismissalKey(h.product_id, h.shop_id))) continue;
      // Neither must the Меди Трейд reference price nor retired shops' rows:
      // the trend compares the MARKET lowest against its own history.
      if (h.shop_id === MEDI_TREDI_SHOP_ID || inactiveShops.has(h.shop_id)) continue;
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
    filteredTotal,
    offset: pageOffset,
    search: search?.display ?? null,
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
