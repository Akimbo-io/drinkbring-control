/**
 * Product search for /competitors (?q=). Pure helpers, no I/O, so the server
 * loader (getCompetitorPriceData) and the unit test share one implementation.
 *
 * Forgiving by design, because the team types fast and in two scripts:
 *  - case, accents ("Moët") and apostrophes ("Daniel's") are ignored, extra
 *    spaces collapse;
 *  - every typed word must appear, in any order ("chivas 18" finds
 *    "Chivas Regal 18 YO"), each one as a substring (ILIKE-style), so a partial
 *    word like "glenfid" still hits;
 *  - Bulgarian Cyrillic input also tries its Latin form: first the curated
 *    brand alias map the matcher uses ("джони" -> "johnnie"), then a plain
 *    BG -> Latin transliteration ("чивас" -> "chivas");
 *  - generic category words ("уиски", "gin", "years"…, the shared STOPWORDS)
 *    are optional when the query also has a real word, so "уиски chivas" still
 *    finds a bottle whose name never says "уиски".
 * The product's Код/SKU and CloudCart id are part of the searchable text.
 */
import { aliasFor } from "@/lib/scrape/brand-aliases.mjs";
import { STOPWORDS } from "@/lib/competitor-tokens.mjs";

/** Longest query we accept; anything longer is cut (it is a search box, not a sheet). */
export const SEARCH_MAX_LEN = 80;

/** Streamlined Bulgarian transliteration (the official 2009 system). */
const BG_TO_LATIN: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh", з: "z", и: "i",
  й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s",
  т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sht",
  ъ: "a", ь: "y", ю: "yu", я: "ya",
};

/** Cyrillic letters -> Latin; any other character passes through unchanged. */
export function transliterateBg(s: string): string {
  let out = "";
  for (const ch of s) out += BG_TO_LATIN[ch] ?? ch;
  return out;
}

/**
 * Lowercase, strip accents (but keep Cyrillic й intact), drop apostrophes,
 * turn every other non letter/digit into a space and collapse spaces. A decimal
 * point between digits survives (comma becomes a dot), so "0,7" finds "0.70л".
 * "Jack Daniel's  Old No.7" -> "jack daniels old no 7".
 */
export function foldSearchText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    // Combining marks, except the breve (U+0306) that makes Cyrillic й.
    .replace(/[\u0300-\u0305\u0307-\u036f]/g, "")
    .normalize("NFC")
    .replace(/['\u2019`\u02bc]/g, "")
    .replace(/(\d),(?=\d)/g, "$1.")
    .replace(/[^\p{L}\p{N}.]+/gu, " ")
    .replace(/(?<!\d)\.|\.(?!\d)/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** One typed word plus the spellings it may appear as in a product name. */
export type SearchTerm = {
  /** Any of these, as a substring of the product's search text, is a hit. */
  forms: string[];
  /** Generic category word: required only if the query has nothing else. */
  optional: boolean;
};

export type ParsedSearch = {
  /** The cleaned query as typed (trimmed, spaces collapsed), for the UI. */
  display: string;
  terms: SearchTerm[];
};

/** Clean the raw ?q= value for display and the URL (keeps the user's casing). */
export function cleanSearchQuery(raw: string | null | undefined): string {
  return (raw ?? "").replace(/\s+/g, " ").trim().slice(0, SEARCH_MAX_LEN);
}

/**
 * Parse a raw ?q= value. Returns null when there is nothing to search for
 * (empty, or only punctuation), so callers fall back to the normal tab view.
 */
export function parseSearchQuery(raw: string | null | undefined): ParsedSearch | null {
  const display = cleanSearchQuery(raw);
  const words = foldSearchText(display).split(" ").filter(Boolean);
  if (words.length === 0) return null;

  const seen = new Set<string>();
  const terms: SearchTerm[] = [];
  for (const w of words) {
    if (seen.has(w)) continue;
    seen.add(w);
    const forms = new Set<string>([w]);
    for (const a of (aliasFor(w) as string[] | null) ?? []) forms.add(a);
    const latin = transliterateBg(w);
    if (latin !== w) forms.add(latin);
    terms.push({ forms: [...forms], optional: STOPWORDS.has(w) });
  }
  // A query made ONLY of generic words ("уиски") still has to match them.
  if (terms.every((t) => t.optional)) {
    for (const t of terms) t.optional = false;
  }
  return { display, terms };
}

/** What one product is searched in. Build once per product. */
export type SearchHaystack = {
  /** Folded name plus its Latin transliteration (Latin input finds Cyrillic names). */
  text: string;
  /** Folded Код/SKU and CloudCart id, split into words ("DB-10234" -> db, 10234). */
  codes: string[];
};

/** Codes this short only match exactly, so "18" never hits product id 4182. */
const CODE_PARTIAL_MIN = 4;

export function buildSearchHaystack(
  name: string,
  ...codes: Array<string | number | null | undefined>
): SearchHaystack {
  const folded = foldSearchText(name);
  const latin = transliterateBg(folded);
  return {
    text: latin !== folded ? `${folded} ${latin}` : folded,
    codes: codes
      .filter((c) => c != null && c !== "")
      .flatMap((c) => foldSearchText(String(c)).split(" "))
      .filter(Boolean),
  };
}

function formHits(h: SearchHaystack, f: string): boolean {
  if (h.text.includes(f)) return true;
  return h.codes.some(
    (c) => c === f || (f.length >= CODE_PARTIAL_MIN && c.includes(f)),
  );
}

/** True when every required term has at least one form in the product's text or codes. */
export function matchesSearch(h: SearchHaystack, query: ParsedSearch): boolean {
  for (const t of query.terms) {
    if (t.optional) continue;
    if (!t.forms.some((f) => formHits(h, f))) return false;
  }
  return true;
}

/**
 * Bottle volume in ml parsed from a product name ("0.70л", "700ml", "1 L",
 * "50 мл"), or null when the name carries none. Used only for ordering search
 * results (PR #46's rule: full-size bottles above miniatures).
 */
export function volumeMlFromName(name: string): number | null {
  const ml = name.match(/(\d{2,4})\s*(?:ml|мл)(?=$|[\s.,);%/])/i);
  if (ml) return Number(ml[1]);
  const cl = name.match(/(\d{1,3})\s*cl(?=$|[\s.,);/])/i);
  if (cl) return Number(cl[1]) * 10;
  const l = name.match(/(?<![\d.,])(\d{1,2}(?:[.,]\d{1,3})?)\s*[lл](?=$|[\s.,);/])/i);
  if (l) {
    const n = Number(l[1].replace(",", "."));
    if (Number.isFinite(n) && n > 0 && n < 10) return Math.round(n * 1000);
  }
  return null;
}

/** Under this a bottle is a miniature/sample and sorts below full-size ones. */
export const MINI_ML = 500;

/** 1 for a miniature (< 500 ml), 0 otherwise. Unknown volume counts as full-size. */
export function sizeRank(volumeMl: number | null): number {
  return volumeMl != null && volumeMl < MINI_ML ? 1 : 0;
}
