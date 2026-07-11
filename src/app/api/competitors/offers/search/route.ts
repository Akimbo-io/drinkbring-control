/**
 * GET /api/competitors/offers/search?q=maccalan — typo-tolerant competitor price lookup.
 *
 * Searches EVERY scraped competitor offer (`competitor_products_raw`, ~21k rows,
 * matched or not) so a worker can type any bottle — even one DrinkBring doesn't
 * stock — and see what the shops charge. NOT `competitor_prices`/`_latest`
 * (those hold only catalog-matched offers).
 *
 * Matching is fuzzy via pg_trgm `strict_word_similarity` (the RPC
 * `competitor_offers_search`, db/050): "Maccalan" finds "Macallan". We gate on
 * the single most-distinctive token (≈ the brand) — extra generic words like
 * "double"/"cask"/"honey" would fuzzy-match half the catalog, so they only BOOST
 * ranking, not the gate. Cyrillic input is bridged to latin via the alias map.
 * Results are sorted by boost then price ascending (the fuzzy brand gate already
 * excludes cheap noise, so price leads and a rare pricey outlier sinks).
 */
import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { aliasFor } from "@/lib/scrape/brand-aliases.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Statutory BGN→EUR rate (fixed by law at the 2026 euro switch). Mirrors
 *  src/lib/competitors.ts so a straggler BGN row can't skew a price by ~1.96. */
const BGN_PER_EUR = 1.95583;
function toEur(price: number | null, currency: string | null): number | null {
  if (price == null) return null;
  if (currency === "BGN") return Math.round((price / BGN_PER_EUR) * 100) / 100;
  return price;
}

/** Only offers seen within this window are shown — the raw table keeps rows for
 *  URLs that later vanished from a shop. Daily cron keeps live shops well inside
 *  30 days. Tunable. */
const FRESH_DAYS = 30;
/** Rows pulled from the RPC before dedupe, and rows returned to the client. */
const CANDIDATE_LIMIT = 300;
const RESULT_CAP = 150;
/** strict_word_similarity gate: real matches score ~0.5, "mac*" lookalikes
 *  (MacGregor/Machos) ≤0.33, so 0.4 cleanly separates them. Lower = more
 *  forgiving of typos but noisier. Tuned against live data (db/050). */
const SIM_THRESHOLD = 0.4;

/** Category / descriptor words that aren't brand-distinctive — dropped so the
 *  gate keys off the brand, not "уиски"/"gin". */
const STOPWORDS = new Set([
  "уиски", "whisky", "whiskey", "водка", "vodka", "джин", "gin", "ром", "rum",
  "ракия", "бренди", "brandy", "коняк", "cognac", "ликьор", "liqueur", "текила",
  "tequila", "вино", "wine", "бира", "beer", "годишно", "години", "год", "years",
  "year", "single", "malt", "молт", "blended", "the", "and", "дъбова",
]);

/** A bare number or a volume token like 700ml / 0.7l / 70cl / 1л. */
const VOLUME_RE = /^\d+(?:[.,]\d+)?(?:ml|мл|l|л|cl|kl)?$/i;

/** Lowercase, drop apostrophes so "Daniel's" → "daniels", split the rest on any
 *  non-letter/digit. Used for both query and offer names. */
function normTokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/['’`ʼ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** Fold a trailing "s" so possessive/plural spellings match (Gordon's ↔ gordons).
 *  Only length ≥ 4 tokens are stemmed, so short words stay exact. */
function stem(t: string): string {
  return t.length >= 4 && t.endsWith("s") ? t.slice(0, -1) : t;
}

/** Distinctive query tokens: brand/variant words only — no numbers, volumes,
 *  stopwords, or 1–2 char noise. */
function distinctiveTokens(s: string): string[] {
  return normTokens(s).filter(
    (t) => t.length >= 3 && !VOLUME_RE.test(t) && !/^\d+$/.test(t) && !STOPWORDS.has(t),
  );
}

/** A token plus its cyrillic→latin alias (stemmed), for the ranking boost. */
function tokenForms(t: string): string[] {
  const a = aliasFor(t)?.[0] as string | undefined;
  return (a && a !== t ? [t, a] : [t]).map(stem);
}

export type OfferResult = {
  id: number;
  name: string;
  shopId: string;
  shopName: string;
  priceEur: number | null;
  volumeMl: number | null;
  inStock: boolean;
  url: string | null;
  image: string | null;
  scrapedAt: string | null;
};

type RpcRow = {
  id: number;
  name: string;
  brand: string | null;
  price: number | null;
  currency: string | null;
  volume_ml: number | null;
  in_stock: boolean | null;
  url: string | null;
  image: string | null;
  shop_id: string;
  shop_name: string | null;
  scraped_at: string | null;
  sim: number;
};

export async function GET(req: Request) {
  if (!(await getAuthUser())) return unauthorized();

  const q = (new URL(req.url).searchParams.get("q") ?? "").trim();
  if (q.length < 2 || q.length > 80) {
    return NextResponse.json({ ok: true, offers: [], count: 0 });
  }

  const tokens = distinctiveTokens(q);
  const base = tokens.length ? tokens : normTokens(q);
  if (base.length === 0) {
    return NextResponse.json({ ok: true, offers: [], count: 0 });
  }

  // Fuzzy-gate on the single most-distinctive token (≈ brand). Extra words only
  // boost ranking below — gating on the whole phrase floods noise (every
  // "double cask" / "honey" bottle would match).
  const primary = base.reduce((a, b) => (b.length > a.length ? b : a));
  const pQ2 = (aliasFor(primary)?.[0] as string | undefined) ?? "";

  // Non-primary distinctive tokens (alias-expanded, stemmed) drive the boost.
  const boostGroups = tokens
    .filter((t) => t !== primary)
    .map((t) => tokenForms(t));

  const since = new Date(Date.now() - FRESH_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const sb = await getSupabaseServerClient();
  const { data, error } = await sb.rpc("competitor_offers_search", {
    p_q: primary,
    p_q2: pQ2,
    p_since: since,
    p_limit: CANDIDATE_LIMIT,
    p_threshold: SIM_THRESHOLD,
  });

  if (error) {
    return NextResponse.json(
      { ok: false, error: error.message, message: "Търсенето се провали. Опитай пак." },
      { status: 500 },
    );
  }

  const scored = ((data ?? []) as RpcRow[]).map((r) => {
    const offStems = new Set(
      [...normTokens(r.name), ...normTokens(r.brand ?? "")].map(stem),
    );
    // +1 per non-primary query token whose (alias) form appears in the offer —
    // floats "Macallan Double Cask" above plain "Macallan" for a 3-word query,
    // WITHOUT counting the (possibly typo'd) primary token, so a lone exact
    // misspelling can never outrank the real bottles.
    const boost = boostGroups.reduce(
      (n, forms) => n + (forms.some((f) => offStems.has(f)) ? 1 : 0),
      0,
    );
    const offer: OfferResult = {
      id: r.id,
      name: r.name,
      shopId: r.shop_id,
      shopName: r.shop_name ?? r.shop_id,
      priceEur: toEur(r.price, r.currency),
      volumeMl: r.volume_ml,
      inStock: r.in_stock !== false, // fail-open, mirrors src/lib/competitors.ts
      url: r.url,
      image: r.image,
      scrapedAt: r.scraped_at,
    };
    return { offer, boost };
  });

  // More matched extra-words first; cheapest within each tier (the worker's
  // chosen sort), nulls last; scraped_at breaks remaining ties.
  scored.sort(
    (a, b) =>
      b.boost - a.boost ||
      (a.offer.priceEur == null
        ? 1
        : b.offer.priceEur == null
          ? -1
          : a.offer.priceEur - b.offer.priceEur) ||
      (b.offer.scrapedAt ?? "").localeCompare(a.offer.scrapedAt ?? ""),
  );

  // A shop often lists the same bottle under two URLs; collapse exact same-shop,
  // same-name, same-price repeats (list already sorted), and cap the output.
  const seen = new Set<string>();
  const offers: OfferResult[] = [];
  for (const { offer } of scored) {
    const key = `${offer.shopId}|${offer.name.toLowerCase()}|${offer.priceEur ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    offers.push(offer);
    if (offers.length >= RESULT_CAP) break;
  }

  return NextResponse.json({ ok: true, offers, count: offers.length });
}
