/**
 * Shared query-tokenization helpers for competitor search — used by BOTH the
 * instant tracked-shop search (api/competitors/offers/search) and the broader
 * web search (api/competitors/offers/web-search) so they tokenize identically.
 * Plain .mjs so it is node-testable and importable straight into the TS routes,
 * matching src/lib/scrape/*.mjs.
 */

/** Category / descriptor words that are not brand-distinctive — dropped so the
 *  gate keys off the brand, not "уиски"/"gin". */
export const STOPWORDS = new Set([
  "уиски", "whisky", "whiskey", "водка", "vodka", "джин", "gin", "ром", "rum",
  "ракия", "бренди", "brandy", "коняк", "cognac", "ликьор", "liqueur", "текила",
  "tequila", "вино", "wine", "бира", "beer", "годишно", "години", "год", "years",
  "year", "single", "malt", "молт", "blended", "the", "and", "дъбова",
]);

/** A bare number or a volume token like 700ml / 0.7l / 70cl / 1л. */
export const VOLUME_RE = /^\d+(?:[.,]\d+)?(?:ml|мл|l|л|cl|kl)?$/i;

/** Lowercase, drop apostrophes so "Daniel's" -> "daniels", split the rest on any
 *  non-letter/digit. Used for both query and offer names. */
export function normTokens(s) {
  return s
    .toLowerCase()
    .replace(/['’`ʼ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** Fold a trailing "s" so possessive/plural spellings match (Gordon's <-> gordons).
 *  Only length >= 4 tokens are stemmed, so short words stay exact. */
export function stem(t) {
  return t.length >= 4 && t.endsWith("s") ? t.slice(0, -1) : t;
}

/** Distinctive query tokens: brand/variant words only, no numbers, volumes,
 *  stopwords, or 1-2 char noise. */
export function distinctiveTokens(s) {
  return normTokens(s).filter(
    (t) => t.length >= 3 && !VOLUME_RE.test(t) && !/^\d+$/.test(t) && !STOPWORDS.has(t),
  );
}
