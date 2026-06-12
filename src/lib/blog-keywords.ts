/**
 * Free Bulgarian keyword research via Google Autocomplete.
 *
 * Ported from the Mac build's keywords.py, bounded for a serverless route:
 * the Python version swept the full а–я alphabet (~60 requests); here the
 * expansion list is capped so a request finishes in ~10–15s. No API key,
 * no paid tools — the same source the SEO skills recommend for long-tail
 * discovery.
 */

const AC = "https://suggestqueries.google.com/complete/search";

const PREFIXES = [
  "как", "кое", "кой", "какво", "защо", "колко",
  "най-добър", "най-добро", "най-добра", "евтино", "цена", "за подарък",
];
const SUFFIXES = [
  "за подарък", "цена", "рецепта", "за начинаещи", "или", "с какво",
  "за лято", "за зима", "за жена", "за мъж",
];
/** Trimmed alphabet sweep — the highest-yield letters for drink terms. */
const ALPHABET = [..."абвгдекмпрст"];

export type KeywordIntent = "transactional" | "commercial" | "informational";

const INTENT: Array<[KeywordIntent, string[]]> = [
  ["transactional", ["купи", "поръчай", "доставка", "онлайн", "цена", "промоция", "магазин"]],
  ["commercial", ["най-добър", "най-добро", "най-добра", "за подарък", "сравнение", "или", "vs", "ревю", "мнения", "евтино"]],
  ["informational", ["как", "защо", "какво", "кое", "кой", "колко", "рецепта", "разлика", "за начинаещи", "ползи"]],
];

function classify(kw: string): KeywordIntent {
  const low = kw.toLowerCase();
  for (const [intent, markers] of INTENT) {
    if (markers.some((m) => low.includes(m))) return intent;
  }
  return "informational";
}

export async function autocomplete(query: string): Promise<string[]> {
  const params = new URLSearchParams({ client: "firefox", hl: "bg", gl: "bg", q: query });
  try {
    const res = await fetch(`${AC}?${params}`, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(6000),
    });
    const data = (await res.json()) as unknown;
    return Array.isArray(data) && Array.isArray((data as unknown[])[1])
      ? ((data as unknown[])[1] as string[])
      : [];
  } catch {
    return []; // network hiccup — skip this expansion, don't fail the run
  }
}

export type KeywordBuckets = Record<KeywordIntent, string[]>;

export async function mineKeywords(seed: string, maxTerms = 60): Promise<KeywordBuckets> {
  const s = seed.trim().toLowerCase();
  const queries = [
    s,
    ...PREFIXES.map((p) => `${p} ${s}`),
    ...SUFFIXES.map((x) => `${s} ${x}`),
    ...ALPHABET.map((ch) => `${s} ${ch}`),
  ];
  const stem = s.split(/\s+/)[0];

  const found = new Map<string, KeywordIntent>();
  // Small concurrent batches: fast, but not a burst Google would throttle.
  const BATCH = 5;
  for (let i = 0; i < queries.length && found.size < maxTerms * 3; i += BATCH) {
    const batch = queries.slice(i, i + BATCH);
    const results = await Promise.all(batch.map((q) => autocomplete(q)));
    for (const list of results) {
      for (const raw of list) {
        const kw = raw.trim().toLowerCase();
        if (kw.includes(stem) && !found.has(kw)) found.set(kw, classify(kw));
      }
    }
  }

  const buckets: KeywordBuckets = { transactional: [], commercial: [], informational: [] };
  for (const [kw, intent] of found) buckets[intent].push(kw);
  for (const k of Object.keys(buckets) as KeywordIntent[]) buckets[k].sort();
  return buckets;
}
