/**
 * Precise matching for the catalog's "Провери цени при конкуренти" lookup
 * (GET /api/competitors/offers/search). Pure helpers, no I/O, so the route and
 * the unit test share one implementation.
 *
 * The database RPC (db/051) still finds candidates fuzzily on the brand word,
 * but the lookup used to show every candidate, so "chivas regal 12" also
 * listed Chivas 18, Chivas 25 and every 120-year-anniversary bottle. This module
 * grades each candidate so only real matches are shown by default:
 *
 *  - every meaningful word of the query must be in the offer name (any order),
 *    with the same Cyrillic help as the /competitors search (PR #97): curated
 *    brand aliases plus plain BG -> Latin transliteration, on both sides;
 *  - numbers must match as whole numbers: "12" matches "12 YO" / "12г" but never
 *    "18", "120" or "1.2";
 *  - a typed volume ("0.7", "0,7л", "70cl", "1L", "50ml") must equal the offer's
 *    volume, so 0.7 л and 1 л are told apart; offers with no known volume pass;
 *  - text in quotes, Google style (`"chivas regal 12"`, „...“ or “...”), must
 *    appear as that phrase, in that order;
 *  - generic words ("уиски", "whisky", "single malt", "years") are optional
 *    unless the query has nothing else, and age suffixes after a number
 *    ("12 Years Old", "12YO", "12 г.") are ignored, so "12 years" = "12YO".
 *
 * Tiers: "exact" (the whole query appears as one phrase in the name, ranked
 * first), "words" (every requirement met, in another order or with words in
 * between), "similar" (the fuzzy candidate fails a requirement: hidden unless
 * the operator turns on „Покажи и подобни“).
 */
import { aliasFor } from "@/lib/scrape/brand-aliases.mjs";
import { STOPWORDS, stem } from "@/lib/competitor-tokens.mjs";
import { foldSearchText, transliterateBg, SEARCH_MAX_LEN } from "@/lib/competitor-search";

export type OfferMatchTier = "exact" | "words" | "similar";

/** Sort order of the tiers: exact phrase first, fuzzy leftovers last. */
export const TIER_RANK: Record<OfferMatchTier, number> = { exact: 0, words: 1, similar: 2 };

/** One query or name token with the spellings it may be compared as. */
type Tok = {
  kind: "word" | "number";
  /** The folded token as written ("chivas", "12", "0.7"). */
  raw: string;
  /** Comparable forms: stemmed self, brand alias, BG -> Latin transliteration. */
  forms: string[];
  /** Generic category word (STOPWORDS): optional in queries, skipped in phrases. */
  generic: boolean;
};

export type OfferQuery = {
  /** Quoted phrases, each a token sequence that must appear in order. */
  phrases: Tok[][];
  /** Words and numbers outside quotes; each must appear somewhere. */
  words: Tok[];
  /** Every meaningful token in typed order, for the "exact" tier. */
  sequence: Tok[];
  /** Typed bottle volume in ml, or null. */
  volumeMl: number | null;
  /** True when the query contained quotes. */
  quoted: boolean;
};

/** Units that turn the preceding number into a bottle volume (factor to ml). */
const UNIT_ML: Record<string, number> = {
  ml: 1, мл: 1,
  cl: 10, сл: 10,
  l: 1000, л: 1000, lt: 1000, ltr: 1000, литър: 1000, литра: 1000, литъра: 1000, литри: 1000,
};

/** Age-statement suffixes ignored right after a number ("12 years old", "12YO", "12г"). */
const AGE_SUFFIX = new Set([
  "yo", "y", "yr", "yrs", "year", "years", "old", "г", "год", "години", "годишно",
  "годишен", "годишна", "aged",
]);

/** Opening/closing quote characters accepted as phrase delimiters. */
const QUOTE_RE = /["“”„«»]/;

function wordForms(w: string): string[] {
  const forms = new Set<string>([stem(w)]);
  for (const a of (aliasFor(w) as string[] | null) ?? []) forms.add(stem(a));
  const latin = transliterateBg(w);
  if (latin !== w) forms.add(stem(latin));
  return [...forms];
}

type Lexed = { toks: Tok[]; volumeMl: number | null };

/**
 * Fold a string and split it into word / number tokens, pulling out a bottle
 * volume (number + unit) and dropping age suffixes after numbers.
 * "Chivas Regal 12YO 0,7л 40%" -> chivas, regal, 12, 40 (volume 700).
 */
function lex(text: string): Lexed {
  const parts = foldSearchText(text).match(/\d+(?:\.\d+)?|\p{L}+/gu) ?? [];
  const toks: Tok[] = [];
  let volumeMl: number | null = null;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (/^\d/.test(p)) {
      const unit = parts[i + 1];
      if (unit != null && UNIT_ML[unit] != null) {
        const ml = Math.round(Number(p) * UNIT_ML[unit]);
        if (ml > 0 && ml <= 10_000 && volumeMl == null) volumeMl = ml;
        i += 1;
        continue;
      }
      toks.push({ kind: "number", raw: p, forms: [p], generic: false });
      while (parts[i + 1] != null && AGE_SUFFIX.has(parts[i + 1])) i += 1;
      continue;
    }
    if (UNIT_ML[p] != null && p.length <= 3) continue; // stray unit ("л" on its own)
    toks.push({ kind: "word", raw: p, forms: wordForms(p), generic: STOPWORDS.has(p) });
  }
  return { toks, volumeMl };
}

/** A bare decimal under 5 in a query ("0.7", "1.75") means litres. */
function bareLitres(tok: Tok): number | null {
  if (tok.kind !== "number" || !tok.raw.includes(".")) return null;
  const n = Number(tok.raw);
  return n > 0 && n < 5 ? Math.round(n * 1000) : null;
}

/**
 * Parse what the operator typed. Returns null when nothing searchable is left.
 * `"chivas regal" 12 0,7` -> phrase [chivas regal], word 12, volume 700.
 */
export function parseOfferQuery(raw: string | null | undefined): OfferQuery | null {
  const input = (raw ?? "").slice(0, SEARCH_MAX_LEN);
  // Split on quotes: odd segments are quoted. An unclosed quote runs to the end.
  const segments = input.split(QUOTE_RE);
  const quoted = segments.length > 1;
  const phrases: Tok[][] = [];
  const words: Tok[] = [];
  const sequence: Tok[] = [];
  let volumeMl: number | null = null;

  segments.forEach((seg, idx) => {
    const { toks, volumeMl: v } = lex(seg);
    if (v != null && volumeMl == null) volumeMl = v;
    const kept: Tok[] = [];
    for (const t of toks) {
      const litres = bareLitres(t);
      if (litres != null) {
        if (volumeMl == null) volumeMl = litres;
        continue;
      }
      kept.push(t);
    }
    if (kept.length === 0) return;
    if (idx % 2 === 1) phrases.push(kept);
    else words.push(...kept);
    sequence.push(...kept);
  });

  if (sequence.length === 0 && volumeMl == null) return null;

  // Generic words are optional unless the query is made only of them ("уиски").
  const onlyGeneric = sequence.every((t) => t.generic);
  if (onlyGeneric) for (const t of sequence) t.generic = false;

  // Phrases skip generic words too, unless that leaves the phrase empty.
  const cleanPhrases = phrases
    .map((ph) => {
      const core = ph.filter((t) => !t.generic);
      return core.length ? core : ph;
    })
    .filter((ph) => ph.length > 0);

  return {
    phrases: cleanPhrases,
    words: words.filter((t) => !t.generic),
    sequence: sequence.filter((t) => !t.generic),
    volumeMl,
    quoted,
  };
}

/** Minimum query-word length for prefix matching ("glenfid" -> "glenfiddich"). */
const PREFIX_MIN = 4;

/** Does query token q equal name token n? Numbers: exact. Words: shared form,
 *  or (loose words only) a prefix of 4+ letters, so a half-typed word still hits. */
function tokMatches(q: Tok, n: Tok, allowPrefix: boolean): boolean {
  if (q.kind !== n.kind) return false;
  if (q.kind === "number") return Number(q.raw) === Number(n.raw);
  for (const qf of q.forms) {
    for (const nf of n.forms) {
      if (qf === nf) return true;
      if (allowPrefix && qf.length >= PREFIX_MIN && nf.startsWith(qf)) return true;
    }
  }
  return false;
}

/** True when `seq` appears contiguously in `hay` (exact token equality). */
function containsSequence(hay: Tok[], seq: Tok[]): boolean {
  if (seq.length === 0) return true;
  outer: for (let i = 0; i + seq.length <= hay.length; i++) {
    for (let j = 0; j < seq.length; j++) {
      if (!tokMatches(seq[j], hay[i + j], false)) continue outer;
    }
    return true;
  }
  return false;
}

/**
 * Grade one competitor offer against a parsed query.
 * `volumeMl` is the offer's stored volume; when null it is read from the name.
 */
export function gradeOffer(
  name: string,
  volumeMl: number | null,
  q: OfferQuery,
): OfferMatchTier {
  const lexed = lex(name);
  const offerVol = volumeMl ?? lexed.volumeMl;
  // Phrase matching ignores generic words on the name side as well.
  const core = lexed.toks.filter((t) => !t.generic);

  if (q.volumeMl != null && offerVol != null && Math.abs(offerVol - q.volumeMl) > 1) {
    return "similar";
  }
  for (const ph of q.phrases) {
    // A phrase made only of generic words is compared against the full name.
    const hay = ph.every((t) => t.generic) ? lexed.toks : core;
    if (!containsSequence(hay, ph)) return "similar";
  }
  for (const w of q.words) {
    if (!lexed.toks.some((n) => tokMatches(w, n, true))) return "similar";
  }
  return containsSequence(core, q.sequence) ? "exact" : "words";
}

/** A slice of an offer name, flagged when it is one of the matched words. */
export type NameSegment = { text: string; hit: boolean };

/**
 * Split an offer name into segments with the words that matched the query
 * flagged, so the card can show the operator WHY the offer is listed.
 * Chunks are taken from the original name (no folding), so casing is kept.
 */
export function highlightName(name: string, q: OfferQuery | null): NameSegment[] {
  if (!q) return [{ text: name, hit: false }];
  const terms = [...q.sequence, ...q.phrases.flat()];
  const out: NameSegment[] = [];
  const push = (text: string, hit: boolean) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.hit === hit) last.text += text;
    else out.push({ text, hit });
  };
  const chunkRe = /[\p{L}\p{N}]+(?:['’.,][\p{L}\p{N}]+)*/gu;
  let pos = 0;
  for (const m of name.matchAll(chunkRe)) {
    const start = m.index ?? 0;
    push(name.slice(pos, start), false);
    const chunk = m[0];
    const lexed = lex(chunk);
    const hit =
      lexed.toks.some((n) => terms.some((t) => tokMatches(t, n, true))) ||
      (q.volumeMl != null && lexed.volumeMl != null && Math.abs(lexed.volumeMl - q.volumeMl) <= 1);
    push(chunk, hit);
    pos = start + chunk.length;
  }
  push(name.slice(pos), false);
  return out;
}
