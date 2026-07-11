/**
 * GET /api/competitors/offers/search?q=макалан — competitor price lookup.
 *
 * The catalog page's in-stage filter only re-orders the ~50 rows already on
 * screen. This endpoint is the opposite: it searches EVERY scraped competitor
 * offer so a worker can type any bottle and see what the shops charge for it —
 * even for products DrinkBring doesn't stock yet (the main use case).
 *
 * Reads `competitor_products_raw` (the raw-offer store, ~21k rows) directly, NOT
 * `competitor_prices` / `competitor_prices_latest` — those hold only offers
 * matched to our catalog and would silently drop every unstocked product.
 *
 * Bulgarian users type cyrillic ("макалан") while most offers are latin
 * ("Macallan"), so we reuse the matcher's curated brand-alias map to search
 * BOTH spellings. Relevance is a lightweight token-overlap score (the full
 * matcher's findMatches is tuned for full-catalog SKU matching and misfires on
 * a pre-filtered single-brand candidate set); results are then sorted by price
 * ascending within each relevance tier so the cheapest genuine match leads.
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
 *  URLs that later vanished from a shop, so an unbounded search would surface
 *  long-dead listings. Daily cron keeps live shops well inside 30 days. Tunable. */
const FRESH_DAYS = 30;

/** Rows pulled from the DB for JS ranking, and rows returned to the client.
 *  RESULT_CAP is generous because the client filters the flat list by volume
 *  (0.7 л vs miniatures), so every size present must survive the cap. */
const CANDIDATE_CAP = 500;
const RESULT_CAP = 150;

/** Category / descriptor words that aren't brand-distinctive — dropped from the
 *  relevance tokens so "уиски"/"vodka" alone don't gate or inflate a score. */
const STOPWORDS = new Set([
  "уиски", "whisky", "whiskey", "водка", "vodka", "джин", "gin", "ром", "rum",
  "ракия", "бренди", "brandy", "коняк", "cognac", "ликьор", "liqueur", "текила",
  "tequila", "вино", "wine", "бира", "beer", "годишно", "години", "год", "years",
  "year", "single", "malt", "молт", "blended", "the", "and", "дъбова",
]);

/** A bare number or a volume token like 700ml / 0.7l / 70cl / 1л. */
const VOLUME_RE = /^\d+(?:[.,]\d+)?(?:ml|мл|l|л|cl|kl)?$/i;

/** Lowercase, drop apostrophes so "Daniel's" → "daniels", split the rest on any
 *  non-letter/digit. Used for BOTH the query and offer names so scoring is
 *  apostrophe/punctuation-safe on either side. */
function normTokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/['’`ʼ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** Fold a trailing "s" so possessive/plural spellings match: the alias map
 *  sometimes targets the singular ("гордонс"→"gordon") while the offer name
 *  normalizes to "gordons" ("Gordon's"), and vice-versa. Only length ≥ 4 tokens
 *  are stemmed, so short words ("don") stay exact and precision holds. */
function stem(t: string): string {
  return t.length >= 4 && t.endsWith("s") ? t.slice(0, -1) : t;
}

/** Distinctive query tokens for the relevance gate: brand/variant words only —
 *  no numbers, volumes, stopwords, or 1–2 char noise. */
function distinctiveTokens(s: string): string[] {
  return normTokens(s).filter(
    (t) => t.length >= 3 && !VOLUME_RE.test(t) && !/^\d+$/.test(t) && !STOPWORDS.has(t),
  );
}

/** The query as typed plus its brand-alias-expanded (cyrillic→latin) variant,
 *  so a cyrillic query also searches the latin spelling shops actually use. */
function queryVariants(q: string): string[] {
  const low = q.toLowerCase();
  const expanded = low
    .split(/\s+/)
    .map((tok) => (aliasFor(tok)?.[0] as string | undefined) ?? tok)
    .join(" ");
  return expanded !== low ? [low, expanded] : [low];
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

type RawRow = {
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
  scraped_at: string | null;
  competitor_shops: { name: string } | { name: string }[] | null;
};

export async function GET(req: Request) {
  if (!(await getAuthUser())) return unauthorized();

  const q = (new URL(req.url).searchParams.get("q") ?? "").trim();
  if (q.length < 2 || q.length > 80) {
    return NextResponse.json({ ok: true, offers: [], count: 0 });
  }

  const variants = queryVariants(q);
  // Union of distinctive tokens across both spellings — an offer scores for
  // whichever spelling it happens to use.
  const qTokens = [...new Set(variants.flatMap(distinctiveTokens))];

  // ILIKE patterns for the coarse fetch: each distinctive token, plus its
  // s-stripped stem (Gordon's/Grant's/Daniel's keep the apostrophe in the raw
  // DB text, so "%gordons%" wouldn't retrieve "Gordon's" — "%gordon%" does; the
  // JS token score below re-confirms precision on the apostrophe-stripped name).
  const patternSet = new Set<string>();
  for (const t of qTokens) {
    patternSet.add(t);
    if (t.endsWith("s") && t.length >= 5) patternSet.add(t.slice(0, -1));
  }
  // No distinctive tokens (e.g. someone typed just a volume) → fall back to the
  // whole query as one substring so the search still returns something sane.
  if (patternSet.size === 0) patternSet.add(normTokens(q).join(" "));

  const orExpr = [...patternSet]
    .map((p) => `name.ilike.%${p}%,brand.ilike.%${p}%`)
    .join(",");

  const freshCutoff = new Date(
    Date.now() - FRESH_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const sb = await getSupabaseServerClient();
  const { data, error } = await sb
    .from("competitor_products_raw")
    .select(
      "id, name, brand, price, currency, volume_ml, in_stock, url, image, shop_id, scraped_at, competitor_shops ( name )",
    )
    .gte("scraped_at", freshCutoff)
    .or(orExpr)
    .order("scraped_at", { ascending: false })
    .limit(CANDIDATE_CAP);

  if (error) {
    return NextResponse.json(
      { ok: false, error: error.message, message: "Търсенето се провали. Опитай пак." },
      { status: 500 },
    );
  }

  const scored = ((data ?? []) as RawRow[])
    .map((r) => {
      const offStems = new Set(
        [...normTokens(r.name), ...normTokens(r.brand ?? "")].map(stem),
      );
      // How many distinctive query tokens the offer actually contains (compared
      // by stem). This rejects substring false-positives from the coarse ILIKE
      // (e.g. query "don" ILIKE-matches "London" but "don" ∉ {london, dry, gin}).
      const score = qTokens.length
        ? qTokens.reduce((n, t) => n + (offStems.has(stem(t)) ? 1 : 0), 0)
        : 1;
      const shop = Array.isArray(r.competitor_shops)
        ? r.competitor_shops[0]
        : r.competitor_shops;
      const offer: OfferResult = {
        id: r.id,
        name: r.name,
        shopId: r.shop_id,
        shopName: shop?.name ?? r.shop_id,
        priceEur: toEur(r.price, r.currency),
        volumeMl: r.volume_ml,
        inStock: r.in_stock !== false, // fail-open, mirrors src/lib/competitors.ts
        url: r.url,
        image: r.image,
        scrapedAt: r.scraped_at,
      };
      return { offer, score };
    })
    .filter((s) => s.score >= 1);

  // Best matches first; within a relevance tier the cheapest offer leads (the
  // worker's chosen sort), nulls last. scraped_at breaks remaining ties.
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      (a.offer.priceEur == null
        ? 1
        : b.offer.priceEur == null
          ? -1
          : a.offer.priceEur - b.offer.priceEur) ||
      (b.offer.scrapedAt ?? "").localeCompare(a.offer.scrapedAt ?? ""),
  );

  // A shop often lists the same bottle under two URLs (raw is unique on
  // shop_id+url, not product), which would show as identical duplicate rows.
  // Collapse exact same-shop, same-name, same-price repeats (list is already
  // sorted, so the best-ranked survives), and cap the output.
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
