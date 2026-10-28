/**
 * Strict "is this sheet row already in the shop?" name rules.
 *
 * Why this exists (client feedback, 28 Oct 2026): the „Нови продукти" pile kept
 * showing products the shop already sells. Two gaps let them through:
 *   1. Many live products carry NO Код on their CloudCart variant (e.g. „Коняк
 *      Hennessy XO 700ml“, „Водка Absolut Citron 700ml“), so the exact-Код check
 *      can't see them, and
 *   2. the fuzzy fallback (the competitor matcher) only bridges Cyrillic to Latin
 *      through a hand-made brand alias list, so an all-caps Microinvest name like
 *      „ХЕНЕСИ ХО 0.7/40“ or „ЧИВАС РЕГАЛ 12Г 0.7/40“ matched nothing at all.
 *
 * This module compares names on a phonetic skeleton (Cyrillic transliterated,
 * spelling variants folded: Hennessy/Хенеси, Passport/Паспорт, Citron/Цитрон)
 * and only calls a row a duplicate when the STRUCTURE agrees too:
 *   - same brand (the lead word),
 *   - same line (every other significant word matches on both sides),
 *   - same age statement, same XO/VSOP/VS designation, same vintage, same colour,
 *   - same bottle size (both sides must state it).
 * Everything that passes the brand check but misses one of the soft rules is a
 * "possible" duplicate, for a human to decide. A hard conflict (different size,
 * age, vintage, designation or colour) is not a duplicate at all.
 *
 * Pure: no network, no DB. Unit-tested in scripts/_catalog-dedup-rules.test.mts.
 */
import { aliasFor } from "./scrape/brand-aliases.mjs";

export type DedupVerdict = "same" | "possible";

/** What we extract from one product name. */
export type NameFacts = {
  /** Significant words, each as a set of comparable spellings (skeletons). */
  tokens: string[][];
  volumeMl: number | null;
  /** Net weight in grams (chocolate, sweets). */
  weightG: number | null;
  abv: number | null;
  age: number | null;
  vintage: number | null;
  /** XO / VSOP / VS / VO designations. */
  grades: string[];
  colors: string[];
  /** Product type groups named in the text (whisky, vodka, sparkling…). */
  types: string[];
  /** Gift set: bottle plus glasses, stand, cooler, socks… */
  bundle: boolean;
};

/* ---------------------------------------------------------------------------
   Spelling skeleton
--------------------------------------------------------------------------- */
const CYR: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh", з: "z", и: "i", й: "i",
  к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u",
  ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sht",
  // ъ is the schwa Bulgarian uses for English "er/ar/o" (Уокър, Трипъл): drop it.
  ъ: "", ь: "", ю: "yu", я: "ya", ѝ: "i", ё: "yo", ы: "i", э: "e",
};

/**
 * Fold one word to a spelling-agnostic skeleton, so a Bulgarian transliteration
 * and the brand's Latin spelling meet: „Хенеси“ and „Hennessy“ → "enesi",
 * „Паспорт“ and „Passport“ → "pasport", „Цитрон“ and „Citron“ → "sitron".
 */
export function skeleton(word: string): string {
  let s = word.toLowerCase();
  s = s.replace(/[а-яёѝ]/g, (c) => CYR[c] ?? c);
  // Strip Latin accents (Añejo, Crème) after transliteration.
  s = s.normalize("NFD").replace(/[̀-ͯ]/g, "");
  s = s.replace(/[^a-z0-9]/g, "");
  if (/^\d+$/.test(s)) return s;
  s = s
    .replace(/dzh|dj/g, "j")
    .replace(/zh/g, "j")
    .replace(/sch/g, "sh")
    .replace(/ph/g, "f")
    .replace(/ck/g, "k")
    .replace(/q/g, "k")
    // Latin "ch" is Bulgarian х in Michter's/Михтърс, Loch/Лох, Glenfiddich/
    // Гленфидих and ч in Chivas/Чивас; with h dropped below, both sides fold to
    // the same thing only if "ch" goes the way of "h".
    .replace(/ch/g, "h")
    .replace(/c(?=[eiy])/g, "s")
    .replace(/c/g, "k")
    .replace(/x/g, "ks")
    .replace(/w/g, "u")
    .replace(/h/g, "")
    .replace(/ts/g, "s")
    .replace(/z/g, "s")
    .replace(/y/g, "i")
    .replace(/oo|ou/g, "u")
    .replace(/ie|ee|ea/g, "i")
    // Bulgarian „ей“ is English long a (Trace/Трейс, Estate/Естейт), and the
    // English silent final e has no Bulgarian letter (Rare/Реър, Pure/Пюр).
    .replace(/ei/g, "e")
    .replace(/(.)\1+/g, "$1")
    .replace(/(...)e$/, "$1");
  return s;
}

/** Levenshtein distance, small strings only. */
function lev(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return prev[b.length];
}

/** Two skeletons name the same word. Numbers must be equal. Longer words may
 *  differ by about one letter in four (Glenfidi/Glenfidic, Sandon/Andon); 3-letter
 *  words by one letter, and only after the same first letter (Ris/Rise). */
function skelMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (/^\d/.test(a) || /^\d/.test(b)) return false;
  const min = Math.min(a.length, b.length);
  if (min < 3) return false;
  const d = lev(a, b);
  // Up to 4 letters the first letter must agree too (Ponte is not Conte).
  if (min <= 4 && a[0] !== b[0]) return false;
  if (min >= 4) return 1 - d / Math.max(a.length, b.length) >= 0.75;
  return d <= 1;
}

function tokenMatch(a: string[], b: string[]): boolean {
  for (const x of a) for (const y of b) if (skelMatch(x, y)) return true;
  return false;
}

/* ---------------------------------------------------------------------------
   Name parsing
--------------------------------------------------------------------------- */
// Product type words. The shop leads every name with one („Уиски Chivas Regal“),
// Microinvest names usually don't, so they are not part of the name match; but
// when BOTH names state a type and the types differ (Водка vs Мента from the
// same maker) it's a different product.
const TYPE_GROUPS: Array<[string, string[]]> = [
  ["whisky", ["уиски", "whisky", "whiskey", "бърбън", "bourbon"]],
  ["vodka", ["водка", "vodka"]],
  ["gin", ["джин", "gin"]],
  ["rum", ["ром", "rum"]],
  ["brandy", ["коняк", "cognac", "бренди", "brandy", "арманяк", "armagnac", "калвадос", "calvados"]],
  ["rakia", ["ракия", "rakia", "гроздова", "сливова", "кайсиева"]],
  ["liqueur", ["ликьор", "liqueur"]],
  ["mint", ["мента"]],
  ["anise", ["узо", "ouzo", "мастика", "анасонова", "пастис", "pastis", "абсент", "absinthe"]],
  ["tequila", ["текила", "tequila", "мескал", "mezcal"]],
  ["vermouth", ["вермут", "vermouth"]],
  ["wine", ["вино", "wine"]],
  [
    "sparkling",
    ["шампанско", "champagne", "просеко", "prosecco", "спуманте", "spumante", "спументе",
      "фризанте", "frizzante", "пенливо", "игристо", "кава", "cava", "креман", "cremant"],
  ],
  ["beer", ["бира", "beer", "сайдер", "cider"]],
  ["water", ["вода", "water"]],
  ["chocolate", ["шоколад", "chocolate", "бонбони", "бонбоми", "нуга"]],
  ["book", ["книга", "book"]],
];
const TYPE_OF = new Map<string, string>();
for (const [g, words] of TYPE_GROUPS) for (const w of words) TYPE_OF.set(w, g);

// Words that say nothing about WHICH product it is: packaging, age/size units,
// filler. Compared after lowercasing, before the skeleton.
const STOP = new Set([
  "напитка", "напитки",
  "blended", "blend", "scotch", "single", "malt", "бленд", "блендед", "сингъл", "малц", "малцово",
  "подарък", "подаръчен", "подаръчна", "gift",
  // Bottle-size words: the size itself is compared as a number.
  "магнум", "magnum", "мини", "mini",
  "шотландско", "ирландско", "японско", "американско",
  "years", "year", "old", "yo", "г", "год", "години", "годишен", "годишно", "годишна", "y",
  "ml", "мл", "l", "л", "lt", "литър", "литра", "cl", "сл", "гр", "g", "kg", "кг",
  "abv", "vol", "алк",
  "кут", "кутия", "кутийка", "box", "giftbox", "туба", "тубус", "tube", "tin", "case",
  "нов", "нова", "new", "мл.", "бр", "pcs",
  "и", "с", "със", "от", "на", "за", "в", "по", "the", "of", "and", "with", "de", "la", "le",
  "drinkbring",
]);

const COLOR_WORDS: Array<[string, RegExp]> = [
  ["red", /^(?:red|червен[аио]?|ред)$/],
  ["black", /^(?:black|черен|черна|черно|блек)$/],
  ["blue", /^(?:blue|син|синя|синьо|блу)$/],
  ["white", /^(?:white|бял|бяла|бяло|уайт)$/],
  ["gold", /^(?:gold|златен|златна|златно|голд)$/],
  ["silver", /^(?:silver|сребърен|сребърна|силвър)$/],
  ["green", /^(?:green|зелен[аио]?|грийн)$/],
  ["pink", /^(?:pink|розов[аио]?|пинк)$/],
];

// Gift sets: the bottle plus something else. A plain bottle and its gift set
// are different products. A bare box („+КУТ.“, „с кутия“) is just packaging.
const BUNDLE_RE =
  /(?:\+\s*\d|\+\s*(?:чаш|стойк|охлад|чорап)|чаш[аи]|glass(?:es)?\b|стойка|охладител|чорапи|люлка|комплект|подаръчен\s+(?:сет|комплект)|gift\s*(?:set|pack)|\bset\b|\d\s*[xх×]\s*\d)/i;

const NUM = "(\\d+(?:[.,]\\d+)?)";
// A unit must be followed by a non-letter (JS \b ignores Cyrillic).
const END = "(?=[^a-zа-я]|$)";

function toNum(s: string): number {
  return Number(s.replace(",", "."));
}

/** Bottle size in ml from a name (or a sheet volume cell). */
export function parseVolume(text: string): number | null {
  const t = text.toLowerCase();
  let m = t.match(new RegExp(`${NUM}\\s*(?:ml|мл)${END}`));
  if (m) return Math.round(toNum(m[1]));
  m = t.match(new RegExp(`${NUM}\\s*(?:cl|сл)${END}`));
  if (m) return Math.round(toNum(m[1]) * 10);
  m = t.match(new RegExp(`${NUM}\\s*(?:l|л|lt|литър|литра)\\.?(?=[^a-zа-я]|$)`));
  if (m) {
    const n = toNum(m[1]);
    if (n > 0 && n < 20) return Math.round(n * 1000);
  }
  // Microinvest „0.7/40“, „1Л/40“, „0,750/13.5“, „3/12,5“: litres / ABV.
  m = t.match(/(?:^|[^\d.,])(\d{1,2}(?:[.,]\d{1,3})?)\s*(?:л|l)?\s*\/\s*\d/);
  if (m) {
    const n = toNum(m[1]);
    if (n > 0 && n < 20) return Math.round(n * 1000);
  }
  // A bare sheet cell: "0.750", "1.5", "750".
  m = t.trim().match(/^(\d+(?:[.,]\d+)?)$/);
  if (m) {
    const n = toNum(m[1]);
    if (n > 0 && n < 20) return Math.round(n * 1000);
    if (n >= 20 && n <= 20000) return Math.round(n);
  }
  return null;
}

function parseWeight(t: string): number | null {
  const m = t.match(new RegExp(`${NUM}\\s*(?:гр|g|gr)\\.?${END}`));
  if (m) return Math.round(toNum(m[1]));
  const k = t.match(new RegExp(`${NUM}\\s*(?:кг|kg)${END}`));
  return k ? Math.round(toNum(k[1]) * 1000) : null;
}

function parseAbv(t: string): number | null {
  let m = t.match(/(\d{1,2}(?:[.,]\d{1,2})?)\s*%/);
  if (m) return toNum(m[1]);
  m = t.match(/\d(?:[.,]\d{1,3})?\s*(?:л|l)?\s*\/\s*(\d{1,2}(?:[.,]\d{1,2})?)(?![\d])/);
  if (m) {
    const n = toNum(m[1]);
    return n > 0 && n < 100 ? n : null;
  }
  return null;
}

function parseAge(t: string): number | null {
  const m = t.match(
    /(?:^|[^\d])(\d{1,2})\s*-?\s*(?:years?|yrs?|y\.?o\.?|г\.|год|години|годишн[аеио]?|г(?=[^a-zа-я]|$))/,
  );
  if (m) {
    const n = Number(m[1]);
    if (n >= 3 && n <= 60) return n;
  }
  return null;
}

function parseVintage(t: string): number | null {
  const m = t.match(/(?:^|[^\d])(19[5-9]\d|20[0-3]\d)(?!\d)/);
  return m ? Number(m[1]) : null;
}

function parseGrades(text: string): string[] {
  const out = new Set<string>();
  // Cyrillic needs explicit boundaries (no \b for Cyrillic letters).
  const W = "(?:^|[^a-zа-я])";
  const E = "(?=[^a-zа-я]|$)";
  const vsop = new RegExp(`${W}(?:v\\.?\\s?s\\.?\\s?o\\.?\\s?p|всоп)${E}`, "g");
  if (vsop.test(text)) out.add("vsop");
  // Remove VSOP before looking for VS / VO, which it contains.
  const t = text.replace(vsop, " ");
  if (new RegExp(`${W}(?:x\\.?o|хо)${E}`).test(t)) out.add("xo");
  if (new RegExp(`${W}(?:v\\.?s|вс)${E}`).test(t)) out.add("vs");
  if (new RegExp(`${W}(?:v\\.?o|во)${E}`).test(t)) out.add("vo");
  if (new RegExp(`${W}(?:xxo)${E}`).test(t)) out.add("xxo");
  return [...out].sort();
}

/** Drop everything numeric/unit-like so it can't masquerade as a word. */
function stripMeasures(t: string): string {
  return t
    // Counts of extras ("2 чаши", "6 бр") are not ages or name numbers.
    .replace(/\d+\s*(?:чаш|бр\b|pcs|glass|бутил)/g, " ")
    .replace(/\d+(?:[.,]\d+)?\s*(?:л|l)?\s*\/\s*\d+(?:[.,]\d+)?/g, " ")
    .replace(new RegExp(`${NUM}\\s*(?:ml|мл|cl|сл|l|л|lt|литър|литра|гр|g|gr|кг|kg)\\.?${END}`, "g"), " ")
    .replace(/\d+(?:[.,]\d+)?\s*%/g, " ")
    .replace(
      /(?:^|[^\d])\d{1,2}\s*-?\s*(?:years?|yrs?|y\.?o\.?|г\.|год|години|годишн[аеио]?|г(?=[^a-zа-я]|$))/g,
      " ",
    )
    .replace(/(?:^|[^\d])(?:19[5-9]\d|20[0-3]\d)(?!\d)/g, " ")
    .replace(/(?:^|\s)\d+[.,]\d+(?=\s|$)/g, " ");
}

const GRADE_WORDS = new Set(["xo", "хо", "vsop", "всоп", "vs", "вс", "vo", "во", "xxo", "v.s.o.p", "x.o", "v.s"]);

export function nameFacts(name: string, volumeHint?: string | null): NameFacts {
  const t = name
    .toLowerCase()
    .replace(/[„“”"'’`«»]/g, "")
    // The shop's wine prefix („Бяло вино Manzanos…“) is the wine's type, not a
    // label colour like Johnnie Walker Red, and supplier sheets omit it.
    .replace(/(?:бяло|червено|розово|розе)\s+вино/g, "вино");
  const volumeMl = parseVolume(t) ?? (volumeHint ? parseVolume(volumeHint) : null);
  const age = parseAge(t);
  const words = stripMeasures(t)
    .split(/[\s/\\\-–—,.;:()[\]{}!?&+№#]+/)
    .filter(Boolean);
  const tokens: string[][] = [];
  const colors = new Set<string>();
  const types = new Set<string>();
  for (const w of words) {
    const type = TYPE_OF.get(w);
    if (type) {
      types.add(type);
      continue;
    }
    if (STOP.has(w) || GRADE_WORDS.has(w)) continue;
    const color = COLOR_WORDS.find(([, re]) => re.test(w));
    if (color) {
      colors.add(color[0]);
      continue;
    }
    // A bare number left over is the age when there's no explicit one
    // ("Chivas Regal 12", "Loch Lomond 12"), or part of the name ("101").
    if (/^\d+$/.test(w)) {
      const n = Number(w);
      if (age == null && n >= 3 && n <= 40) {
        // remembered below as a bare age
        tokens.push([`#age${n}`]);
        continue;
      }
      tokens.push([w]);
      continue;
    }
    if (w.length < 2) continue;
    const forms = new Set<string>([skeleton(w)]);
    for (const a of aliasFor(w) ?? []) forms.add(skeleton(a));
    const f = [...forms].filter(Boolean);
    if (f.length) tokens.push(f);
  }
  // Promote a bare age token to the age field.
  let bareAge: number | null = null;
  const kept = tokens.filter((tk) => {
    const m = tk[0].match(/^#age(\d+)$/);
    if (!m) return true;
    if (bareAge == null) bareAge = Number(m[1]);
    return false;
  });
  return {
    tokens: kept,
    volumeMl,
    weightG: parseWeight(t),
    abv: parseAbv(t),
    age: age ?? bareAge,
    vintage: parseVintage(t),
    grades: parseGrades(t),
    colors: [...colors].sort(),
    types: [...types].sort(),
    bundle: BUNDLE_RE.test(t),
  };
}

/* ---------------------------------------------------------------------------
   Comparison
--------------------------------------------------------------------------- */
export type NameComparison = {
  verdict: DedupVerdict | null;
  /** 0..1, share of significant words matched on the weaker side. */
  score: number;
  /** 0..2, words matched on both sides together (tie-break between equals). */
  fit: number;
  /** Why it isn't "same" (for the reviewer's tooltip / debugging). */
  reasons: string[];
};

const sameList = (a: string[], b: string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Compare a sheet row against one shop product.
 *   "same"     brand + line + age + size (+ grade, vintage, colour) all agree.
 *   "possible" same brand and most of the line, but something soft is unsure
 *              (size missing on one side, an extra word, different ABV…).
 *   null       not the same product (different brand, or a hard conflict).
 */
export function compareNames(sheet: NameFacts, shop: NameFacts): NameComparison {
  const reasons: string[] = [];
  const none = (why: string): NameComparison => ({ verdict: null, score: 0, fit: 0, reasons: [why] });
  if (!sheet.tokens.length || !shop.tokens.length) return none("няма думи за сравнение");

  // Brand: the sheet's first significant word must appear in the shop name
  // (the shop's first word is usually its brand too, after the type word).
  const leadOk =
    shop.tokens.some((t) => tokenMatch(sheet.tokens[0], t)) ||
    sheet.tokens.some((t) => tokenMatch(shop.tokens[0], t));
  if (!leadOk) return none("друга марка");

  // Hard conflicts: both sides state it and it differs → different product.
  if (sheet.volumeMl != null && shop.volumeMl != null) {
    const dv = Math.abs(sheet.volumeMl - shop.volumeMl);
    if (dv > Math.max(15, 0.03 * Math.max(sheet.volumeMl, shop.volumeMl))) {
      return none("друг обем");
    }
  }
  if (sheet.weightG != null && shop.weightG != null && sheet.weightG !== shop.weightG) {
    return none("друго тегло");
  }
  // Age: different, or stated on one side only ("Caol Ila Moch" is not
  // "Caol Ila 12", "Bushmills 12" is not "Black Bush") → different bottling.
  if (sheet.age !== shop.age) {
    return none("друга възраст");
  }
  if (sheet.types.length && shop.types.length && !sheet.types.some((x) => shop.types.includes(x))) {
    return none("друг вид напитка");
  }
  if (sheet.vintage != null && shop.vintage != null && sheet.vintage !== shop.vintage) {
    return none("друга реколта");
  }
  if (!sameList(sheet.grades, shop.grades) && (sheet.grades.length || shop.grades.length)) {
    return none("друг клас (XO/VSOP/VS)");
  }
  if (sheet.colors.length && shop.colors.length && !sheet.colors.some((c) => shop.colors.includes(c))) {
    return none("друг цвят");
  }
  if (sheet.bundle !== shop.bundle) {
    return none("подаръчен комплект срещу бутилка");
  }

  // Line: how many significant words find a partner on the other side.
  const sMatched = sheet.tokens.filter((t) => shop.tokens.some((u) => tokenMatch(t, u))).length;
  const pMatched = shop.tokens.filter((t) => sheet.tokens.some((u) => tokenMatch(t, u))).length;
  const covS = sMatched / sheet.tokens.length;
  const covP = pMatched / shop.tokens.length;
  const score = Math.round(Math.min(covS, covP) * 1000) / 1000;
  const fit = covS + covP;

  const colorOnlySheet = sheet.colors.some((c) => !shop.colors.includes(c));
  const colorOnlyShop = shop.colors.some((c) => !sheet.colors.includes(c));
  // Something on the sheet the shop name lacks, and vice versa.
  const sheetExtra = covS < 1 || colorOnlySheet;
  const shopExtra = covP < 1 || colorOnlyShop;

  if (covS < 1) reasons.push("дума от файла липсва в магазина");
  if (covP < 1) reasons.push("допълнителна дума в магазина");
  if (colorOnlySheet || colorOnlyShop) reasons.push("цвят само от едната страна");
  // Size: both must state it. One exception: a shop name with no size is the
  // standard bottle (the catalog's convention), so it equals a 0.7/0.75 sheet row.
  const volumeKnown =
    (sheet.volumeMl != null && shop.volumeMl != null) ||
    (shop.volumeMl == null && sheet.volumeMl != null && sheet.volumeMl >= 700 && sheet.volumeMl <= 750);
  if (!volumeKnown) reasons.push("обемът не е посочен");
  if ((sheet.vintage == null) !== (shop.vintage == null)) reasons.push("реколта само от едната страна");
  if (sheet.abv != null && shop.abv != null && Math.abs(sheet.abv - shop.abv) > 0.6) {
    reasons.push("различен алкохол");
  }

  if (!reasons.length) return { verdict: "same", score, fit, reasons };
  // Borderline: same brand, at least half the words agree on both sides, and
  // the difference is one-sided (one name is a longer form of the other) or
  // small. Both sides carrying their own extra word (Absolut CITRON vs Absolut
  // BLUE) is a different variant, not a possible duplicate.
  const oneSided = !(sheetExtra && shopExtra);
  // Every sheet word is in the (longer) shop name: worth a look even when the
  // shop name carries several extra words („Вода Fiji Natural Artesian Water“).
  const leadsAgree = tokenMatch(sheet.tokens[0], shop.tokens[0]);
  if (covS === 1 && !colorOnlySheet && leadsAgree) return { verdict: "possible", score, fit, reasons };
  if (covS >= 0.5 && covP >= 0.5 && (oneSided || Math.min(covS, covP) >= 0.75)) {
    return { verdict: "possible", score, fit, reasons };
  }
  return { verdict: null, score, fit, reasons };
}

/* ---------------------------------------------------------------------------
   Index over the live catalog
--------------------------------------------------------------------------- */
export type CatalogProduct = { id: number; name: string };

export type NameIndex = {
  products: Array<CatalogProduct & { facts: NameFacts }>;
  /** First two skeleton letters → product indexes (cheap blocking). */
  block: Map<string, number[]>;
};

const blockKey = (s: string) => s.slice(0, 2);

export function buildNameIndex(products: CatalogProduct[]): NameIndex {
  const out: NameIndex = { products: [], block: new Map() };
  for (const p of products) {
    if (!p.name?.trim()) continue;
    const facts = nameFacts(p.name);
    const i = out.products.push({ ...p, facts }) - 1;
    const keys = new Set<string>();
    for (const tk of facts.tokens) for (const f of tk) keys.add(blockKey(f));
    for (const k of keys) {
      const list = out.block.get(k);
      if (list) list.push(i);
      else out.block.set(k, [i]);
    }
  }
  return out;
}

export type NameDuplicate = {
  productId: number;
  name: string;
  verdict: DedupVerdict;
  score: number;
  reasons: string[];
};

/**
 * Shop products a sheet row may duplicate, best first (at most `limit`). A "same"
 * beats any "possible"; among equals the better word overlap wins. `claimed` =
 * product ids another sheet row already matched by exact Код: that row IS that
 * product, so a "same" here is downgraded to "possible" (two sheet rows, one
 * shop product: a human should look).
 */
export function findNameDuplicates(
  name: string,
  volumeHint: string | null | undefined,
  index: NameIndex,
  claimed?: ReadonlySet<number>,
  limit = 3,
): NameDuplicate[] {
  const facts = nameFacts(name, volumeHint);
  if (!facts.tokens.length) return [];
  // Block on the first two words: the brand leads, but a sheet name sometimes
  // opens with a descriptor.
  const cand = new Set<number>();
  for (const tk of facts.tokens.slice(0, 2)) {
    for (const f of tk) for (const i of index.block.get(blockKey(f)) ?? []) cand.add(i);
  }
  const found: Array<{ d: NameDuplicate; rank: number }> = [];
  for (const i of cand) {
    const p = index.products[i];
    const c = compareNames(facts, p.facts);
    if (!c.verdict) continue;
    let verdict = c.verdict;
    const reasons = [...c.reasons];
    if (verdict === "same" && claimed?.has(p.id)) {
      verdict = "possible";
      reasons.push("този продукт вече е разпознат по Код на друг ред");
    }
    found.push({
      d: { productId: p.id, name: p.name, verdict, score: c.score, reasons },
      rank: (verdict === "same" ? 10 : 0) + c.score * 2 + c.fit / 10,
    });
  }
  found.sort((a, b) => b.rank - a.rank || a.d.productId - b.d.productId);
  return found.slice(0, limit).map((x) => x.d);
}

/** The single best match, or null. */
export function findNameDuplicate(
  name: string,
  volumeHint: string | null | undefined,
  index: NameIndex,
  claimed?: ReadonlySet<number>,
): NameDuplicate | null {
  return findNameDuplicates(name, volumeHint, index, claimed, 1)[0] ?? null;
}
