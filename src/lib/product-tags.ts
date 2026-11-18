/**
 * Search tags for CloudCart products (the storefront `/tags/<slug>` links that
 * the on-site search also matches against). Frina's ask (11 Sep): every product
 * gets tags so the site search finds it precisely, including the spellings a
 * shopper actually types („мартел", „белуга", „russian vodka"), and ALL existing
 * products get backfilled without losing the manual tags some already carry.
 *
 * Deterministic on purpose: no AI, no network, same input → same tags. Rules
 * mirror the manual tags already live in the shop, e.g. Beluga 1L:
 *   beluga · белуга · vodka · водка · russian vodka · руска водка
 *
 * Generated tags, in priority order (the cap keeps the first ones):
 *   1. brand, Latin + Cyrillic (Cyrillic only from the curated alias map, never
 *      guessed) + an apostrophe-free variant („maker's mark" → „makers mark")
 *   2. drink type, BG + EN („уиски" + „whisky", „коняк" + „cognac")
 *   3. sub-type / origin from the category („шотландско уиски" + „scotch whisky",
 *      „руска водка" + „russian vodka", „италианско червено вино")
 *   4. region from the name („islay" + „айла", „kentucky" + „кентъки")
 *   5. age statement („12 years" + „12 годишно")
 *   6. notable variants (cask strength, XO/VSOP, gift box, limited edition…)
 *   7. volume („700ml" + „0.7л")
 *
 * All tags are lowercase, whitespace-collapsed and deduped. Existing tags are
 * NEVER removed by mergeTags; the cap only limits how many we ADD.
 */
import { BRAND_ALIASES } from "@/lib/scrape/brand-aliases.mjs";

export const MAX_GENERATED_TAGS = 15;
/** Upper bound on tags we add on top of a product's existing ones. */
export const MAX_TOTAL_TAGS = 20;

export type TagInput = {
  name: string;
  /** CloudCart category name, e.g. „Шотландско уиски". */
  category?: string | null;
  /** CloudCart vendor (= brand) name, or the sheet's brand column. */
  brand?: string | null;
  /** Sheet spec line (region, grape, vintage, ABV…), optional. */
  specs?: string | null;
};

/** Canonical form for comparing and storing a tag. */
export function normalizeTag(t: string): string {
  return t
    .replace(/[’`´]/g, "'")
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Comparison key (case + whitespace folded). „maker's mark" and „makers mark"
 *  stay distinct on purpose: shoppers type both. */
const key = normalizeTag;

// --- brand -------------------------------------------------------------------

/** Latin token → first curated Cyrillic spelling (inverse of BRAND_ALIASES). */
const LATIN_TO_CYR: Map<string, string> = (() => {
  const m = new Map<string, string>();
  for (const [cyr, lat] of BRAND_ALIASES as Map<string, string | string[]>) {
    if (!/^[а-яё]/i.test(cyr)) continue; // a few keys are Latin („john")
    for (const l of Array.isArray(lat) ? lat : [lat]) {
      if (!m.has(l)) m.set(l, cyr);
    }
  }
  return m;
})();

function brandTokens(brand: string): string[] {
  return brand
    .toLowerCase()
    .replace(/[’`´]/g, "'")
    .replace(/'s\b/g, "s")
    .replace(/'/g, "")
    .split(/[^a-zа-яё0-9]+/i)
    .filter(Boolean);
}

/** Cyrillic spelling of a Latin brand, only when EVERY token has a curated
 *  alias (a half-transliterated brand is worse than none). */
export function cyrillicBrand(brand: string): string | null {
  if (/[а-яё]/i.test(brand)) return null; // already Cyrillic
  const toks = brandTokens(brand);
  if (toks.length === 0) return null;
  const out: string[] = [];
  for (const t of toks) {
    if (/^\d+$/.test(t)) {
      out.push(t);
      continue;
    }
    const c = LATIN_TO_CYR.get(t);
    if (!c) return null;
    out.push(c);
  }
  return out.join(" ");
}

/** Latin spelling of a Cyrillic brand (same all-tokens rule). */
export function latinBrand(brand: string): string | null {
  if (!/[а-яё]/i.test(brand)) return null;
  const toks = brandTokens(brand);
  if (toks.length === 0) return null;
  const out: string[] = [];
  for (const t of toks) {
    const v = (BRAND_ALIASES as Map<string, string | string[]>).get(t);
    if (!v) return null;
    out.push(Array.isArray(v) ? v[0] : v);
  }
  return out.join(" ");
}

/** Vendor names that are not brands (store name, placeholders). */
const NOT_A_BRAND = /^(drinkbring(\.com)?|n\/?a|null|unknown|други|без марка)$/i;

/** Words that can follow the type word but are not a brand. */
const NOT_BRAND_WORD = /^(the|whisk(e)?y|vodka|gin|rum|tequila|cognac|brandy|liqueur|wine|single|malt|blended|premium|original|extra|old|new|red|white|black|gold)$/i;

/** No vendor: take the first Latin word after the leading type word
 *  („Водка Kinbu The Japanese…" → „kinbu"). One word only, on purpose: a
 *  second word is as often the product line as the brand. */
function brandFromName(name: string): string | null {
  const words = name.trim().split(/\s+/);
  // Skip the leading type word and any Cyrillic adjective before the brand
  // („Японски ром Ryoma…", „Водка картофена Chopin…").
  let start = 0;
  while (start < 3 && /^[А-Яа-яЁё]/.test(words[start] ?? "")) start++;
  const w = (words[start] ?? "").replace(/[.,;:!?]+$/, "");
  if (!/^[A-Za-z][A-Za-z'’&-]{2,}$/.test(w) || NOT_BRAND_WORD.test(w)) return null;
  return w;
}

function brandTags(brand: string | null | undefined, name: string): string[] {
  const vendor = (brand ?? "").replace(/\s+/g, " ").trim();
  const b = vendor && !NOT_A_BRAND.test(vendor) ? vendor : brandFromName(name);
  if (!b) return [];
  const out: string[] = [];
  let latin = b;
  // Vendor names are sometimes truncated („Maker's" for Maker's Mark). If the
  // product name continues the vendor with one of these known second words,
  // prefer the longer form.
  const esc = b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const longer = name.match(new RegExp(`${esc}\\s+(Mark|Walker|Daniel's|Beam|Goose)(?![A-Za-z])`, "i"));
  if (longer) latin = `${b} ${longer[1]}`;
  out.push(latin);
  if (/['’]/.test(latin)) out.push(latin.replace(/['’]/g, ""));
  const cyr = cyrillicBrand(latin);
  if (cyr) out.push(cyr);
  const lat = latinBrand(latin);
  if (lat) out.push(lat);
  return out;
}

// --- type + category ---------------------------------------------------------

type TypeRule = { re: RegExp; bg: string; en: string };

/** Drink type from the name's leading word (most reliable) or the category.
 *  First match wins; more specific before broader. */
const TYPE_RULES: TypeRule[] = [
  { re: /бърбън|bourbon/i, bg: "бърбън", en: "bourbon" },
  { re: /уиск|whisk/i, bg: "уиски", en: "whisky" },
  { re: /водк|vodka/i, bg: "водка", en: "vodka" },
  { re: /джин|(^|[^a-z])gin([^a-z]|$)/i, bg: "джин", en: "gin" },
  { re: /коняк|cognac/i, bg: "коняк", en: "cognac" },
  { re: /арманяк|armagnac/i, bg: "арманяк", en: "armagnac" },
  { re: /бренди|brandy/i, bg: "бренди", en: "brandy" },
  { re: /мескал|mezcal/i, bg: "мескал", en: "mezcal" },
  { re: /текил|tequila/i, bg: "текила", en: "tequila" },
  { re: /ликьор|liqueur|liquor/i, bg: "ликьор", en: "liqueur" },
  { re: /ракия|rakia/i, bg: "ракия", en: "rakia" },
  { re: /узо|ouzo/i, bg: "узо", en: "ouzo" },
  { re: /мастика|mastika/i, bg: "мастика", en: "mastika" },
  { re: /абсент|absinth/i, bg: "абсент", en: "absinthe" },
  { re: /вермут|vermouth/i, bg: "вермут", en: "vermouth" },
  { re: /грапа|grappa/i, bg: "грапа", en: "grappa" },
  { re: /саке|sake/i, bg: "саке", en: "sake" },
  { re: /шампанск|champagne/i, bg: "шампанско", en: "champagne" },
  { re: /просек|prosecco/i, bg: "просеко", en: "prosecco" },
  { re: /спуманте|spumante/i, bg: "спуманте", en: "spumante" },
  { re: /фризанте|frizzante/i, bg: "фризанте", en: "frizzante" },
  { re: /(^|[^а-я])кава([^а-я]|$)|(^|[^a-z])cava([^a-z]|$)/i, bg: "кава", en: "cava" },
  { re: /(^|[^а-я])бира([^а-я]|$)|(^|[^a-z])beer([^a-z]|$)/i, bg: "бира", en: "beer" },
  { re: /пастис|pastis/i, bg: "пастис", en: "pastis" },
  { re: /(^|[^а-я])чай([^а-я]|$)/i, bg: "чай", en: "tea" },
  { re: /(^|[^а-я])вода([^а-я]|$)/i, bg: "вода", en: "water" },
  { re: /вино|wine/i, bg: "вино", en: "wine" },
  // Last: the short token „ром" must not fire inside „аромат"/„промо".
  { re: /(^|[^а-я])ром([^а-я]|$)|(^|[^a-z])rum([^a-z]|$)/i, bg: "ром", en: "rum" },
];

/** Types that share a category family (a bourbon in „Американско уиски / Бърбън",
 *  a brandy in „Коняк и Бренди", a prosecco in a wine category). */
function family(en: string): string {
  if (en === "bourbon") return "whisky";
  if (en === "cognac" || en === "armagnac") return "brandy";
  if (en === "mezcal") return "tequila";
  if (["champagne", "prosecco", "spumante", "frizzante", "cava"].includes(en)) return "wine";
  return en;
}

function detectType(name: string, category: string | null | undefined): TypeRule | null {
  // The leading word of the title is the shop's own type word („Джин King
  // Robert II" even when it sits in a whisky category), so it wins.
  const lead = name.trim().split(/\s+/)[0] ?? "";
  for (const r of TYPE_RULES) if (r.re.test(lead)) return r;
  if (category) for (const r of TYPE_RULES) if (r.re.test(category)) return r;
  for (const r of TYPE_RULES) if (r.re.test(name)) return r;
  return null;
}

/** Origin adjectives that appear in category names → English for the pair tag. */
const ORIGIN_EN: Array<[RegExp, string]> = [
  [/шотландск/i, "scotch"],
  [/ирландск/i, "irish"],
  [/американск/i, "american"],
  [/японск/i, "japanese"],
  [/канадск/i, "canadian"],
  [/тайванск/i, "taiwanese"],
  [/руск/i, "russian"],
  [/полск/i, "polish"],
  [/френск/i, "french"],
  [/финландск/i, "finnish"],
  [/британск/i, "british"],
  [/немск/i, "german"],
  [/италианск/i, "italian"],
  [/испанск/i, "spanish"],
  [/холандск/i, "dutch"],
  [/шведск/i, "swedish"],
  [/исландск/i, "icelandic"],
  [/швейцарск/i, "swiss"],
  [/латвийск/i, "latvian"],
  [/новозеландск/i, "new zealand"],
  [/португалск/i, "portuguese"],
  [/българск/i, "bulgarian"],
];

/** Category names that say nothing useful to a searcher (promo buckets,
 *  catch-alls). Their tag would just add noise. */
const NOISE_CATEGORY = /промо|други|алкохолни напитки|за подарък|книги|картички|десерти|шоколад|чай|вода|колекционери/i;

/** Clean a CloudCart category name: drop the SEO tail („… | Drinkbring.com"). */
function cleanCategory(category: string): string {
  return category.split("|")[0].split(/\s[–-]\s/)[0].replace(/\s+/g, " ").trim();
}

function categoryTags(category: string | null | undefined, type: TypeRule | null): string[] {
  if (!category) return [];
  const c = cleanCategory(category);
  if (!c || NOISE_CATEGORY.test(c)) return [];
  // A product filed in the wrong category („Джин King Robert II" under
  // Шотландско уиски) must not inherit that category's search words.
  const catType = TYPE_RULES.find((r) => r.re.test(c)) ?? null;
  if (catType && type && family(catType.en) !== family(type.en)) return [];
  const out: string[] = [];
  // „Американско уиски / Бърбън" → both halves are useful on their own.
  for (const part of c.split("/").map((s) => s.trim()).filter(Boolean)) out.push(part);
  // English pair for "<origin> <type>" categories: „Руска водка" → „russian vodka".
  const origin = ORIGIN_EN.find(([re]) => re.test(c));
  if (origin && type) {
    // Scotch is called "scotch whisky", Irish/American "whiskey".
    const en =
      family(type.en) === "whisky"
        ? /irish|american/.test(origin[1]) ? "whiskey" : "whisky"
        : type.en;
    out.push(`${origin[1]} ${en}`);
  }
  if (/бърбън/i.test(c)) out.push("bourbon");
  // Wine colour in English for the wine categories („червено вино" → red wine).
  if (/червено/i.test(c)) out.push("червено вино", "red wine");
  else if (/бяло/i.test(c)) out.push("бяло вино", "white wine");
  else if (/розе/i.test(c)) out.push("розе", "rosé");
  return out;
}

// --- region ------------------------------------------------------------------

const REGIONS: Array<[RegExp, string, string]> = [
  [/islay|айла/i, "islay", "айла"],
  [/speyside|спейсайд/i, "speyside", "спейсайд"],
  [/highland|хайленд/i, "highland", "хайленд"],
  [/lowland|лоуленд/i, "lowland", "лоуленд"],
  [/campbeltown|кембълтаун/i, "campbeltown", "кембълтаун"],
  [/kentucky|кентъки/i, "kentucky", "кентъки"],
  [/tennessee|тенеси/i, "tennessee", "тенеси"],
  [/toscana|tuscany|тоскана/i, "toscana", "тоскана"],
  [/piemonte|пиемонт/i, "piemonte", "пиемонт"],
  [/bordeaux|бордо/i, "bordeaux", "бордо"],
  [/bourgogne|burgundy|бургундия/i, "bourgogne", "бургундия"],
  [/rioja|риоха/i, "rioja", "риоха"],
  [/jalisco|халиско/i, "jalisco", "халиско"],
];

function regionTags(text: string): string[] {
  const out: string[] = [];
  for (const [re, en, bg] of REGIONS) if (re.test(text)) out.push(en, bg);
  return out;
}

// --- age, variants, volume ---------------------------------------------------

/** Age statement: „12 years", „18 YO", „25 г.", „15-годишно". Two digits max,
 *  so a vintage like 2023 never reads as an age. */
export function parseAgeYears(text: string): number | null {
  const m = text.match(
    /(?:^|[^\d])(\d{1,2})\s*[- ]?\s*(?:years?|yrs?|y\.?o\.?|year[- ]old|годишн[аоия]*|години|год\.|г\.)(?![a-zа-я])/i,
  );
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 3 && n <= 60 ? n : null;
}

/** Notable variants. `only` limits a rule to drink types where the word means
 *  what we think („VS" on a cognac, „blanco" on a tequila, „sherry" on a whisky). */
const VARIANTS: Array<[RegExp, string[], only?: string[]]> = [
  [/cask strength|barrel proof|каск стрент/i, ["cask strength"]],
  [/single malt|сингъл малц/i, ["single malt", "сингъл малц"]],
  [/single barrel|сингъл барел/i, ["single barrel"]],
  [/\bblended\b|блендед/i, ["blended"]],
  [/sherry|шери|oloroso|pedro xim/i, ["sherry cask"], ["whisky", "bourbon"]],
  [/\bpeat|торф/i, ["peated", "торфено"], ["whisky"]],
  [/(^|[^a-z])xo([^a-z]|$)/i, ["xo"], ["cognac", "brandy", "armagnac", "rum"]],
  [/vsop/i, ["vsop"], ["cognac", "brandy", "armagnac"]],
  [/(^|[^a-z])vs([^a-z]|$)/i, ["vs"], ["cognac", "brandy", "armagnac"]],
  [/reposado|репосадо/i, ["reposado"], ["tequila", "mezcal"]],
  [/a[nñ]ejo|аньехо/i, ["añejo", "anejo"], ["tequila", "mezcal"]],
  [/blanco|silver|plata|бланко/i, ["blanco"], ["tequila", "mezcal"]],
  [/extra brut|екстра брут/i, ["extra brut"]],
  [/(^|[^a-z])brut([^a-z]|$)|(^|[^а-я])брют([^а-я]|$)/i, ["brut", "брют"]],
  [/limited|лимитиран/i, ["limited edition", "лимитирана серия"]],
  [/gift box|giftbox|подаръчн|в кутия|с кутия|дървена кутия/i, ["подаръчна кутия", "gift box"]],
  [/(с|\+)\s*\d*\s*чаш|with glass/i, ["с чаши", "подаръчен комплект"]],
  [/^\s*\d+\s*(x|х|бутилки|бр\.?)\s/i, ["комплект"]],
  [/безалкохол|alcohol[- ]free|non[- ]alcoholic|0[.,]0\s*%/i, ["безалкохолно", "alcohol free"]],
];

function variantTags(text: string, type: TypeRule | null): string[] {
  const out: string[] = [];
  for (const [re, tags, only] of VARIANTS) {
    if (only && !(type && only.includes(type.en))) continue;
    if (re.test(text)) out.push(...tags);
  }
  return out;
}

/** Bottle volume in ml from „700ml", „0,75 л", „1L.", „50 cl", „1.5 l". */
export function parseVolumeMl(text: string): number | null {
  const m = text.match(/(\d+(?:[.,]\d+)?)\s*(ml|мл|cl|сл|l|л|lt|ltr)(?![a-zа-я])/i);
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return null;
  const u = m[2].toLowerCase();
  const ml = u === "ml" || u === "мл" ? n : u === "cl" || u === "сл" ? n * 10 : n * 1000;
  return ml > 0 && ml <= 20000 ? Math.round(ml) : null;
}

function volumeTags(ml: number | null): string[] {
  if (!ml) return [];
  const litres = String(Number((ml / 1000).toFixed(3))); // 700 → "0.7", 1000 → "1"
  // How the shop writes it: „700ml" / „1L" in titles, „0.7л" / „1л" in search.
  const out = ml >= 1000 ? [`${litres}l`, `${litres}л`] : [`${ml}ml`, `${litres}л`];
  if (ml <= 50) out.push("миниатюра");
  if (ml === 1500) out.push("магнум", "magnum");
  return out;
}

// --- public API --------------------------------------------------------------

/** Dedupe (case/space-insensitive), drop empties and over-long junk, keep order. */
export function dedupeTags(tags: Iterable<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const t = normalizeTag(raw ?? "");
    if (!t || t.length < 2 || t.length > 60) continue;
    const k = key(t);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

/**
 * The tags a product should carry, from data we already have. Pure function:
 * no network, no AI. Capped at MAX_GENERATED_TAGS, highest-value first.
 */
export function generateProductTags(input: TagInput, cap = MAX_GENERATED_TAGS): string[] {
  const name = (input.name ?? "").replace(/\s+/g, " ").trim();
  if (!name) return [];
  const text = `${name} ${input.specs ?? ""}`;
  const type = detectType(name, input.category);

  const age = parseAgeYears(text);
  const tags = dedupeTags([
    ...brandTags(input.brand, name),
    ...(type ? [type.bg, type.en] : []),
    // A bourbon is also searched as plain whisky.
    ...(type?.en === "bourbon" ? ["уиски", "whisky"] : []),
    ...categoryTags(input.category, type),
    ...regionTags(text),
    ...(age ? [`${age} years`, `${age} годишно`] : []),
    ...variantTags(text, type),
    ...volumeTags(parseVolumeMl(text)),
  ]);
  return tags.slice(0, cap);
}

/**
 * Merge generated tags into a product's existing ones. Existing tags are kept
 * verbatim and first (never removed, never reordered); generated ones are only
 * appended when new, and only up to MAX_TOTAL_TAGS overall (a product that
 * already has many manual tags just gets fewer additions).
 */
export function mergeTags(
  existing: readonly string[],
  generated: readonly string[],
): { tags: string[]; added: string[] } {
  const keep = existing.map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean);
  const seen = new Set(keep.map(key));
  const added: string[] = [];
  for (const g of generated) {
    if (keep.length + added.length >= MAX_TOTAL_TAGS) break;
    const k = key(g);
    if (seen.has(k)) continue;
    seen.add(k);
    added.push(normalizeTag(g));
  }
  return { tags: [...keep, ...added], added };
}
