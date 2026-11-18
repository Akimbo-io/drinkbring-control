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
 *
 * Precise by default (client feedback, 28 Oct): the fuzzy gate only finds
 * CANDIDATES. Each one is graded by src/lib/competitor-offer-match.ts: every
 * word and number of the query must be in the name, a typed volume must match,
 * "quoted text" must appear as that phrase. Offers carry `match`:
 * "exact" (whole query as a phrase, listed first), "words" (all words, any
 * order) or "similar" (fuzzy leftover, hidden in the UI unless the operator
 * turns on „Покажи и подобни“).
 */
import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { aliasFor } from "@/lib/scrape/brand-aliases.mjs";
import { normTokens, stem, distinctiveTokens } from "@/lib/competitor-tokens.mjs";
import { transliterateBg } from "@/lib/competitor-search";
import {
  gradeOffer,
  parseOfferQuery,
  TIER_RANK,
  type OfferMatchTier,
} from "@/lib/competitor-offer-match";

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
/** Rows pulled from the RPC before grading. Every offer that contains the brand
 *  word scores the same similarity, so a big brand (Johnnie Walker, Jack
 *  Daniel's) needs a wide pool or precise matches could be cut off at random.
 *  1000 = PostgREST's default max rows. */
const CANDIDATE_LIMIT = 1000;
/** Rows returned to the client: precise matches, then fuzzy "similar" ones. */
const RESULT_CAP = 150;
const SIMILAR_CAP = 60;
/** strict_word_similarity gate: real matches score ~0.5, "mac*" lookalikes
 *  (MacGregor/Machos) ≤0.33, so 0.4 cleanly separates them. Lower = more
 *  forgiving of typos but noisier. Tuned against live data (db/050). */
const SIM_THRESHOLD = 0.4;

/** Miniatures / samples (under 500 ml) are noise in a price comparison, so they
 *  rank BELOW full-size bottles within the same relevance tier. Otherwise a 50 ml
 *  or 200 ml sample sorts above the 0.7 l and 1 l the worker actually wants (it is
 *  the cheapest, and the tie-break is price). Unknown volume counts as full-size,
 *  so an unparsed bottle is never demoted. */
const MINI_ML = 500;
function sizeRank(volumeMl: number | null): number {
  return volumeMl != null && volumeMl < MINI_ML ? 1 : 0;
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
  /** How well the offer name matches the query (see competitor-offer-match.ts). */
  match: OfferMatchTier;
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

  const tokens: string[] = distinctiveTokens(q);
  const base: string[] = tokens.length ? tokens : normTokens(q);
  if (base.length === 0) {
    return NextResponse.json({ ok: true, offers: [], count: 0 });
  }

  // Fuzzy-gate on the single most-distinctive token (≈ brand). Extra words only
  // boost ranking below — gating on the whole phrase floods noise (every
  // "double cask" / "honey" bottle would match).
  const primary = base.reduce((a, b) => (b.length > a.length ? b : a));
  // Second spelling for the fuzzy gate: the curated brand alias, else a plain
  // BG -> Latin transliteration ("чивас" -> "chivas"), else none.
  const alias = aliasFor(primary)?.[0] as string | undefined;
  const latin = transliterateBg(primary);
  const pQ2 = alias ?? (latin !== primary ? latin : "");
  const parsed = parseOfferQuery(q);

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
      match: parsed ? gradeOffer(r.name, r.volume_ml, parsed) : "similar",
    };
    return { offer, boost };
  });

  // More matched extra-words first; then full-size bottles before miniatures;
  // then cheapest within each tier (the worker's chosen sort), nulls last;
  // scraped_at breaks remaining ties.
  scored.sort(
    (a, b) =>
      TIER_RANK[a.offer.match] - TIER_RANK[b.offer.match] ||
      b.boost - a.boost ||
      sizeRank(a.offer.volumeMl) - sizeRank(b.offer.volumeMl) ||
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
  let precise = 0;
  let similar = 0;
  for (const { offer } of scored) {
    const key = `${offer.shopId}|${offer.name.toLowerCase()}|${offer.priceEur ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (offer.match === "similar") {
      if (similar >= SIMILAR_CAP) continue;
      similar += 1;
    } else {
      if (precise >= RESULT_CAP) continue;
      precise += 1;
    }
    offers.push(offer);
  }

  return NextResponse.json({ ok: true, offers, count: offers.length, precise, similar });
}
