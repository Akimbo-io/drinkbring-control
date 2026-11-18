import { aliasFor } from "./brand-aliases.mjs";

/**
 * Fuzzy product matcher: competitor_products_raw → our products.
 *
 * Strategy:
 *   1. Build an inverted index from our products: significant token → [products]
 *      "Glenfiddich 12 Years Old 700 ml" →
 *        { glenfiddich: [p123], 12: [p123, p456, ...], years: [...], old: [...] }
 *
 *   2. For each raw competitor row:
 *        - normalize the name (drop category words, lowercase, latinize cyrillic)
 *        - tokenize (3+ chars, not stopwords)
 *        - find candidate products that share ≥2 tokens
 *        - score each candidate by Jaccard overlap of significant tokens,
 *          boosted if brand matches and volume matches
 *        - take the highest-scoring candidate above threshold
 *
 * Threshold 0.55 keeps false matches rare while still catching "Glenfiddich
 * 12 Years Old 700 ml" ↔ "Уиски Glenfiddich 12 Years Old 700ml 40%".
 */

const STOPWORDS = new Set([
  // Category words — these tell us nothing about which SKU it is
  "уиски", "водка", "джин", "ром", "ракия", "коняк", "бренди",
  "ликьор", "ликьорче", "вино", "шампанско", "текила", "мескал",
  "вермут", "мастика", "анасонлийка", "анасонова", "напитка", "напитки",
  "малцово", "blended", "blend", "single", "malt", "whisky",
  "whiskey", "vodka", "gin", "rum", "tequila", "cognac", "brandy",
  "liqueur", "wine", "champagne",
  // Country / region descriptors — common, not distinctive. Critical: these
  // must NOT come back via brand aliases. The alias expansion respects this set.
  "scotch", "irish", "japanese", "american", "canadian",
  "шотландско", "ирландско", "японско", "американско", "канадско",
  // Category-shape words that often appear alongside brand
  "single", "malt", "blend", "blended", "сингъл", "малц", "бленд", "блендед",
  // Bulgarian linguistic glue
  "и", "от", "с", "на", "за", "в", "по", "до", "или", "като",
  "the", "of", "with", "and", "for", "in",
  // Age phrasing (we extract age separately via parseAge)
  "old", "year", "years", "old.", "лет", "години", "год.", "yo",
  "year-old", "годишно", "годишен", "годишна",
  // Edition / quality fluff
  "premium", "deluxe", "edition", "limited", "special", "select",
  "reserve", "extra", "fine", "хубаво", "хубава",
  "колекция", "collection", "series", "серия",
  // Volume / measurement units (we strip the numbers separately)
  "ml", "мл", "литър", "литра", "л", "l", "cl", "сл",
  // ABV / commerce noise
  "abv", "vol.", "vol",
  "купи", "сега", "топ", "цена", "drinkbring", "drinkbring.com",
  // Container / accessory noise
  "бутилка", "кутия", "подарък", "чаша", "чаши", "тин", "тубус",
  "картонена", "коробка", "box", "tin", "tube",
  // Pour-spout cap ("Финландия с дозатор") — packaging, not identity; rare
  // enough in the catalog to otherwise count as an ultra-distinctive token.
  "дозатор",
  // "label"/"етикет" themselves say nothing (every color variant has them).
  // The color WORDS are not stopworded — tokenize() canonicalizes them
  // (червен → red) so bilingual color SKUs still share a token, and the
  // colorSet guard in findMatches rejects cross-color matches outright.
  "етикет", "label",
  // Bottle-variant fluff
  "резерва", "reserva", "magnum", "магнум", "miniature", "миниатюра",
]);

/** Lowercase + transliterate common cyrillic-latin similarities. */
function normalize(s) {
  return s
    .toLowerCase()
    .replace(/[„""''«»()[\]{}.,!?:;]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Strip volume/ABV/price tokens so they don't dominate the score. */
function stripMeasures(s) {
  return s
    .replace(/\d{1,4}\s*(?:ml|мл|cl)\b/gi, " ")
    .replace(/\d{1,2}(?:[.,]\d)?\s*l\b/gi, " ")
    .replace(/\d{1,2}(?:[.,]\d)?\s*%/g, " ")
    .replace(/€?\s*\d+[.,]?\d*\s*(?:bgn|лв\.?|€)?/gi, " ");
}

/**
 * Canonical color forms — cyrillic/inflected color adjectives map to one
 * Latin token so "Червен Етикет" and "Red Label" share "red". The token
 * carries low IDF weight (colors are common) but keeps color-only SKUs
 * like "Beefeater Pink" matchable.
 */
const COLOR_CANON = new Map([
  ["червен", "red"], ["червена", "red"], ["червено", "red"], ["red", "red"],
  ["син", "blue"], ["синя", "blue"], ["синьо", "blue"], ["blue", "blue"],
  ["чер", "black"], ["черен", "black"], ["черна", "black"], ["черно", "black"], ["black", "black"],
  ["бял", "white"], ["бяла", "white"], ["бяло", "white"], ["white", "white"],
  ["златен", "gold"], ["златна", "gold"], ["златно", "gold"], ["голд", "gold"], ["gold", "gold"],
  ["сребърен", "silver"], ["сребърна", "silver"], ["силвър", "silver"], ["silver", "silver"],
  ["зелен", "green"], ["зелена", "green"], ["зелено", "green"], ["green", "green"],
  ["розов", "pink"], ["розова", "pink"], ["розово", "pink"], ["pink", "pink"],
  // Cyrillic TRANSLITERATIONS (не преводи) — offer files write "Блек"/"Ред".
  ["блек", "black"], ["блу", "blue"], ["ред", "red"], ["уайт", "white"], ["пинк", "pink"],
]);

/**
 * Tokenize for matching — significant words only.
 *
 * Also expands cyrillic brand transliterations to their Latin canonical form
 * (Джак → jack, Гленфидих → glenfiddich) so a competitor row written purely
 * in cyrillic can still match against a Latin-named product in our DB.
 */
function tokenize(name) {
  const normalized = normalize(stripMeasures(name));
  const out = new Set();
  for (const raw of normalized.split(/[\s/\\-]+/)) {
    const w = raw.replace(/^['"-]+|['"-]+$/g, "");
    if (w.length < 2 || STOPWORDS.has(w)) continue;
    const color = COLOR_CANON.get(w);
    if (color) {
      out.add(color);
      continue;
    }
    out.add(w);
    for (const alias of aliasFor(w) ?? []) {
      if (!STOPWORDS.has(alias)) out.add(alias);
    }
  }
  return [...out];
}

/**
 * Extract the whisky/spirit age (years) from a product name.
 *
 * Explicit (age keyword adjacent — unambiguous):
 *   "Macallan 12 Year Old"           → { age: 12, explicit: true }
 *   "Macallan 25 г. Old Sherry Oak"  → { age: 25, explicit: true }
 *   "Lagavulin 16y.o."               → { age: 16, explicit: true }
 *
 * Bare-number fallback (spirits convention puts the age right after the
 * brand without a keyword — these caused our worst mismatches, e.g.
 * "Glen Scotia 15" ↔ "Glen Scotia 10YO"):
 *   "Glen Scotia 15"                 → { age: 15, explicit: false }
 *   "Лагавулин 12 Special Release"   → { age: 12, explicit: false }
 *   "Pastis 51"                      → null (51 > 40 — name, not age)
 *   "Водка X 0.7 л"                  → null (decimal / volume context)
 *   "с 6 чаши"                       → null (count of glasses)
 *
 * IMPORTANT: 1-2 digit number only. Three+ digits = volume (cl?) or vintage.
 */
function parseAge(name) {
  if (!name) return null;
  // Bulgarian forms: г., год., години, годишно
  // English forms:   year, years, yr, yrs, y.o., yo
  // [\s-]* — hyphenated forms ("13-year-old") count as explicit too.
  const m = name.match(
    /\b(\d{1,2})[\s-]*(?:year(?:s)?\b|y\.?\s?o\.?|yr\.?|г\.|год\.|години\b|годишно\b)/i,
  );
  if (m) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n >= 3 && n <= 70) return { age: n, explicit: true };
  }
  // Bare standalone 1-2 digit number, 3..40, not a measure/count/decimal.
  for (const bm of name.matchAll(/(\d{1,2})/g)) {
    const i = bm.index;
    const before = i > 0 ? name[i - 1] : " ";
    const after = name.slice(i + bm[1].length);
    if (!/[\s„"(]/.test(before)) continue;                  // mid-word / №10 / 12/12
    if (/^[.,]\d/.test(after)) continue;                    // decimal: 4.5l, 43,1%
    if (/^\s*(?:ml|мл|cl|сл|l\b|л\b|л\.|%|x\b|×)/i.test(after)) continue; // measure
    if (/^\s*(?:чаш|бутил|глас|бр\b|pack|pcs)/i.test(after)) continue;    // count
    if (!/^$|^[\s).,]/.test(after)) continue;               // must end the token
    const n = Number(bm[1]);
    if (n >= 3 && n <= 40) return { age: n, explicit: false };
  }
  return null;
}

/**
 * Gift packs / multi-bottle bundles / miniatures aren't comparable SKUs —
 * skip them. Applied to BOTH sides: a competitor bundle must not match our
 * bottle, and our gift sets ("Monkey Shoulder с чаша за подарък") must not
 * be priced against a competitor's plain bottle.
 *
 * NOTE: JS \b is ASCII-only — it never fires next to cyrillic letters, so
 * cyrillic words live in their own non-\b alternations.
 */
function isBundle(name) {
  if (!name) return false;
  return (
    /\b(?:gift\s*pack|gift\s*box|gift\s*set|bundle|2\s*bottles?|miniatures?)\b/i.test(name) ||
    /(?:пакет|комплект|миниатюра|подаръчен|подарък)/i.test(name) ||
    /(?:mini|мини)(?=\s|$|[.,)])/i.test(name) ||
    /чаш(?:а|и)/i.test(name) ||      // "с чаша", "+ 2 Чаши в Кутия"
    /\+\s*\d/.test(name) ||          // "0.700 + 2 ..."
    /\s\+\s/.test(name) ||           // "Jack Daniels 700 ml + Jack Daniels honey"
    /\d\s*[xх×]\s*\d/i.test(name) || // "2 х 1.0L", "6x200 мл"
    /^\s*\d+\s*[xх×]\s/i.test(name)  // leading multiplier: "2 x Водка Beluga 1л."
  );
}

/**
 * Variant designators that mark a DIFFERENT bottling of the same brand
 * (Mount Gay Silver ↔ Mount Gay XO; Busnel VSOP ↔ Pere Magloire Heritage).
 * Tested on the RAW name — "V.S.O.P" tokenizes to single letters after
 * punctuation stripping, so token-level checks miss it.
 * Present on exactly one side → not the same SKU.
 */
function variantSet(name) {
  const out = new Set();
  if (/v\.?\s?s\.?\s?o\.?\s?p/i.test(name) || /всоп/i.test(name)) out.add("vsop");
  else if (/\bv\.?\s?o\b/i.test(name) || /(?:^|\s)во(?=\s|$|[.,)])/i.test(name)) out.add("vo");
  if (/\bx\.?\s?o\b/i.test(name) || /(?:^|\s)хо(?=\s|$|[.,)])/i.test(name)) out.add("xo");
  return out;
}

/**
 * Numbered edition: "Tanqueray №10", "Legend No. 5". A number the brand
 * uses as the product's NAME, not an age. Mismatch = different product.
 */
function variantNo(name) {
  const m = name.match(/(?:№|\bno\.?\s)\s*(\d{1,3})/i);
  return m ? m[1] : null;
}

/**
 * Bottling vintage ("Glen Moray 2006 Rum Cask"). Distinct vintages are
 * distinct products; a vintage on exactly one side is a strong differ-signal.
 */
function parseVintage(name) {
  const m = name.match(/\b(19[5-9]\d|20[0-3]\d)\b/);
  return m ? Number(m[1]) : null;
}

/**
 * Label colors. STOPWORDS keeps them out of the similarity score (so
 * "Walker Blue" can't match "Barbayani Blue" on the color), but WITHIN a
 * brand the color IS the SKU: Johnnie Walker Blue ≠ Red ≠ Black. Extracted
 * here as a separate guard dimension. Cyrillic adjectives inflect, so we
 * match stems on the original name.
 */
const COLOR_STEMS = [
  // Cyrillic transliterations (Блек/Ред/Блу…) carry no ASCII \b — anchor them
  // with explicit boundaries so "Редефайн"/"Блуум" don't false-positive.
  ["red",    /\bred\b|червен|(?:^|\s)ред(?=\s|$|[.,)])/i],
  ["blue",   /\bblue\b|син(?:ьо|я|и)?(?=\s|$|[.,)])|(?:^|\s)блу(?=\s|$|[.,)])/i],
  ["black",  /\bblack\b|черен|черна|(?:^|\s)чер(?=\s|$)|(?:^|\s)блек(?=\s|$|[.,)])/i],
  ["green",  /\bgreen\b|зелен/i],
  ["gold",   /\bgold\b|злат|голд/i],
  ["white",  /\bwhite\b|(?:^|\s)бял|бяла|(?:^|\s)уайт(?=\s|$|[.,)])/i],
  ["silver", /\bsilver\b|сребър|силвър/i],
  // Pink was missing entirely — "Гордънс" happily matched "Gordon's Premium
  // Pink" because the guard never saw pink as a color (2026-08-03).
  ["pink",   /\bpink\b|розов|пинк/i],
];

function colorSet(name) {
  const out = new Set();
  for (const [canon, re] of COLOR_STEMS) if (re.test(name)) out.add(canon);
  return out;
}

/**
 * Lead (brand-position) tokens of a name. In spirits naming the brand
 * leads, so requiring the lead token of one side to appear in the other
 * side's token set kills cross-brand confusions that survive on rare
 * shared descriptors (Jagermeister ↔ Jameson "Cold Brew", Balvenie ↔
 * Bushmills "Caribbean Cask Finish").
 *
 * Bilingual names ("Бъркшир Данделион / Berkshire Dandelion") get the lead
 * of EACH "/"-separated segment, so the Latin half is always represented.
 */
function leadTokens(name) {
  const set = new Set();
  for (const segment of name.split("/")) {
    const normalized = normalize(stripMeasures(segment));
    for (const raw of normalized.split(/[\s\\-]+/)) {
      const w = raw.replace(/^['"-]+|['"-]+$/g, "");
      if (w.length < 2 || STOPWORDS.has(w) || /^\d+$/.test(w)) continue;
      if (COLOR_CANON.has(w)) continue; // a color is never the brand
      set.add(w);
      for (const a of aliasFor(w) ?? []) set.add(a);
      break; // first significant token of this segment only
    }
  }
  return set.size > 0 ? set : null;
}

/** True when the lead set contains a Latin token — i.e. the brand is in a
 *  comparable script (directly Latin, or cyrillic with a known alias). */
function leadComparable(set) {
  for (const t of set) if (/[a-z]/.test(t)) return true;
  return false;
}

/**
 * Volume parser shared by both sides of the match. Handles ml/мл and the
 * tricky "L vs л" — our DB names mix both ("1.00л" cyrillic, "700ml" latin).
 */
function parseVolumeMl(name) {
  if (!name) return null;
  // Try ml / мл first (3-digit volumes typical of bottles). We can't use
  // \b after мл because JS ASCII word boundaries don't treat cyrillic as
  // word chars — use an explicit lookahead instead.
  const ml = name.match(/(\d{2,4})\s*(?:ml|мл)(?=\s|$|\.|,|\)|;|%)/i);
  if (ml) {
    const n = Number(ml[1].replace(",", "."));
    if (Number.isFinite(n)) return Math.round(n);
  }
  // Then "1l", "0.7l", "1.75 л", "1,00л.", etc — covers both Latin "l" and
  // Cyrillic "л". The trailing \. is optional. We require it to be at the
  // end of a number-only sequence so we don't pick up "л" inside words.
  const l = name.match(/(\d{1,2}(?:[.,]\d{1,3})?)\s*[lл]\.?(?:\s|$|\.|,|\)|;)/i);
  if (l) {
    const n = Number(l[1].replace(",", "."));
    if (Number.isFinite(n) && n > 0 && n < 10) return Math.round(n * 1000);
  }
  // "0.7/40", "1/40", "0,700/37,5" — the volume/ABV slash pair Frina's sheets
  // (and some catalog names) use. Liters < 5 and ABV 15–70 keep non-volume
  // pairs out ("Pastis 12/12", "Black Bush 80/20 PX" are cask ratios).
  const pair = name.match(/(?<!\d)(\d(?:[.,]\d{1,3})?)\s*\/\s*(\d{2}(?:[.,]\d)?)(?=\s|$|[.,);])/);
  if (pair) {
    const lit = Number(pair[1].replace(",", "."));
    const abv = Number(pair[2].replace(",", "."));
    if (lit > 0 && lit < 5 && abv >= 15 && abv <= 70) return Math.round(lit * 1000);
  }
  return null;
}

/**
 * Still wine vs sparkling (champagne/prosecco/spumante): totally different
 * products that share brand-ish tokens, and the worst kind of mismatch to show
 * Frina. Classify ONLY on explicit words — sparkling wins over a stray "вино"
 * ("Пенливо вино") and an unclassified name never rejects anything.
 */
function wineClass(name) {
  if (/шампанск|champagne|просеко|prosecco|спуманте|spumante|пенлив|фризанте|frizzante/i.test(name)) {
    return "sparkling";
  }
  if (/(?:^|\s)вино(?=\s|$|[.,)])|\bwine\b/i.test(name)) return "still";
  return null;
}

/** Build an inverted token index from our products. */
export function buildIndex(products) {
  const index = new Map(); // token → Set<productId>
  const productTokens = new Map(); // productId → Set<token>
  const productVolume = new Map(); // productId → ml | null
  const productAge = new Map(); // productId → { age, explicit } | null
  const productLead = new Map(); // productId → Set<token> | null
  const productMeta = new Map(); // productId → { variants, no, vintage, isMini }
  for (const p of products) {
    // Our gift sets / bundles / minis must never be priced against a
    // competitor's plain bottle — exclude them from the index entirely.
    if (isBundle(p.name)) continue;
    const tokens = new Set(tokenize(p.name));
    productTokens.set(p.id, tokens);
    productVolume.set(p.id, parseVolumeMl(p.name));
    productAge.set(p.id, parseAge(p.name));
    productLead.set(p.id, leadTokens(p.name));
    productMeta.set(p.id, {
      variants: variantSet(p.name),
      no: variantNo(p.name),
      vintage: parseVintage(p.name),
      colors: colorSet(p.name),
      isMini: /\b(?:50|100|200|350)\s*(?:ml|мл)\b/i.test(p.name),
      wineClass: wineClass(p.name),
    });
    for (const t of tokens) {
      if (!index.has(t)) index.set(t, new Set());
      index.get(t).add(p.id);
    }
  }
  // IDF-style rarity: token → 1 / log(1 + frequency). Rare tokens like
  // "Sakurao" count much more than common ones like "12".
  const tokenWeight = new Map();
  for (const [t, set] of index.entries()) {
    tokenWeight.set(t, 1 / Math.log(1 + set.size));
  }
  return { index, productTokens, productVolume, productAge, productLead, productMeta, tokenWeight };
}

/**
 * Return [{ productId, confidence }] sorted desc. May be empty.
 *
 * Scoring:
 *   - Weighted token overlap: sum of tokenWeight(t) for shared t, divided by
 *     the sum over union. Rare brand tokens dominate; "12", "old" don't.
 *   - Volume match (within 5ml) adds a bonus; mismatch is a strong negative
 *     so 50ml miniatures don't beat 700ml flagships of the same SKU.
 *   - At least 1 token shared, and the highest-weight shared token must be
 *     "distinctive" (weight > MIN_RARE_WEIGHT) — otherwise the match is
 *     based on common words alone.
 */
const MIN_RARE_WEIGHT = 0.25; // tokens appearing in ≤50 products

export function findMatches(rawName, rawVolumeMl, products, index, opts = {}) {
  // 0.60 — raised from 0.55 once brand aliasing brought in more candidates.
  // At 0.55 the long tail of "shared 1 brand-class word" matches (Captain
  // Morgan White ↔ Captain Morgan Dark; Walker Blue ↔ Barbayani Blue) slipped
  // through. Higher threshold + stopword'd label colors handle most.
  const threshold = opts.threshold ?? 0.6;
  const volumeBonus = opts.volumeBonus ?? 0.15;
  // Both default to 2 for scraped shop listings (long names, noise likely).
  // Hand-typed short queries ("Hendrick's", "Beluga 1/40") legitimately carry
  // ONE distinctive token — importers pass 1 to accept them.
  const minTokens = opts.minTokens ?? 2;
  const minDistinctive = opts.minDistinctive ?? 2;
  // For TRUSTED-complete names (offer files, hand-typed lists): the name states
  // the full product, so a color on the product side that's absent from the raw
  // name means a DIFFERENT variant (plain "Гордънс" must not match "Gordon's
  // Pink") — reject instead of the default soft penalty.
  const strictColor = opts.strictColor ?? false;

  // Skip gift packs / multi-bottle bundles outright — they aren't comparable
  // to a single-bottle SKU on our side.
  if (isBundle(rawName)) return [];

  const rawTokens = new Set(tokenize(rawName));
  if (rawTokens.size < minTokens) return [];

  const rawAge = parseAge(rawName);
  const rawLead = leadTokens(rawName);
  const rawVariants = variantSet(rawName);
  const rawNo = variantNo(rawName);
  const rawVintage = parseVintage(rawName);
  const rawColors = colorSet(rawName);
  const rawWine = wineClass(rawName);
  // If the scraper didn't store a volume (older rows / drinkstrade pre-fix),
  // parse it from the name ourselves so the volume guard still works.
  const effectiveRawVolume = rawVolumeMl ?? parseVolumeMl(rawName);

  const candidateSet = new Set();
  for (const t of rawTokens) {
    const candidates = index.index.get(t);
    if (candidates) for (const id of candidates) candidateSet.add(id);
  }

  const scored = [];
  for (const productId of candidateSet) {
    const productTokenSet = index.productTokens.get(productId);
    if (!productTokenSet) continue;

    let interW = 0;
    let unionW = 0;
    const sharedWeights = [];
    const seen = new Set();
    for (const t of rawTokens) {
      const w = index.tokenWeight.get(t) ?? 0.05;
      const inProduct = productTokenSet.has(t);
      unionW += w;
      if (inProduct) {
        interW += w;
        seen.add(t);
        sharedWeights.push(w);
      }
    }
    for (const t of productTokenSet) {
      if (seen.has(t)) continue;
      const w = index.tokenWeight.get(t) ?? 0.05;
      unionW += w;
    }
    if (unionW === 0) continue;
    let score = interW / unionW;

    // Reject matches where the only "distinctive" overlap is one borderline
    // token like "японско" or "anniversary". Require at least 2 distinctive
    // shared tokens (weight > MIN_RARE_WEIGHT).
    const distinctiveShared = sharedWeights.filter(
      (w) => w >= MIN_RARE_WEIGHT,
    ).length;
    if (distinctiveShared < minDistinctive) continue;

    // Lead-token brand containment: the brand leads a spirit name, so one
    // side's lead token (or a brand alias of it) must appear in the other
    // side's tokens. Kills cross-brand confusion that survives on rare
    // shared descriptors (Jagermeister ↔ Jameson "Cold Brew Coffee").
    // Only enforced when BOTH leads are script-comparable (Latin directly,
    // or cyrillic with a known alias) — an unaliased cyrillic brand
    // ("Аберлор") can't be judged against "Aberlour" and must not reject.
    const productLead = index.productLead.get(productId);
    if (rawLead && productLead && leadComparable(rawLead) && leadComparable(productLead)) {
      let leadOk = false;
      for (const t of productLead) if (rawTokens.has(t)) { leadOk = true; break; }
      if (!leadOk) for (const t of rawLead) if (productTokenSet.has(t)) { leadOk = true; break; }
      if (!leadOk) continue;
    }

    // Variant designators (XO/VSOP/VO), numbered editions (№10) and
    // vintages on exactly one side (or differing) = different bottling.
    const meta = index.productMeta.get(productId) ?? {
      variants: new Set(), no: null, vintage: null, colors: new Set(), isMini: false,
      wineClass: null,
    };
    // A still wine must never be priced against champagne/prosecco (Frina's
    // guideline): both sides explicitly classified AND different → reject.
    if (rawWine && meta.wineClass && rawWine !== meta.wineClass) continue;
    if (rawVariants.size !== meta.variants.size) continue;
    {
      let variantsMatch = true;
      for (const v of rawVariants) if (!meta.variants.has(v)) { variantsMatch = false; break; }
      if (!variantsMatch) continue;
    }
    if (rawNo !== meta.no) continue; // №10 ≠ plain; №10 = №10 passes
    if (rawVintage != null && meta.vintage != null && rawVintage !== meta.vintage) {
      continue; // 2006 bottling ≠ 2014 bottling
    }
    if ((rawVintage == null) !== (meta.vintage == null)) {
      score -= 0.15; // vintage on one side only — likely a special bottling
    }

    // Label colors: both declared and disjoint → different SKU of the same
    // brand (Johnnie Walker Blue ≠ Red). One side only → mild uncertainty,
    // or a hard reject when the raw name is trusted-complete (strictColor).
    if (rawColors.size > 0 && meta.colors.size > 0) {
      let colorShared = false;
      for (const c of rawColors) if (meta.colors.has(c)) { colorShared = true; break; }
      if (!colorShared) continue;
    } else if (rawColors.size !== meta.colors.size) {
      if (strictColor && meta.colors.size > rawColors.size) continue;
      score -= 0.15;
    }

    // Volume match — crucial for picking the 700ml flagship over a 50ml mini.
    // If both sides know their volume AND they differ by more than 100ml,
    // these aren't the same SKU — reject outright. The earlier soft penalty
    // let a 1L bottle match a 50ml miniature when text was nearly identical.
    const productVolume = index.productVolume.get(productId);
    // Mini/named-miniature products are excluded from the index by isBundle;
    // meta.isMini covers volume-pattern names ("X 200ml") that remain.
    const productIsMini = meta.isMini;
    // ≤350ml = small format (50/100/200/350 flasks & minis). When the other
    // side's volume is unknown it's almost always the standard 700ml bottle.
    const rawIsMini = effectiveRawVolume != null && effectiveRawVolume <= 350;

    if (productVolume != null && effectiveRawVolume != null) {
      const dv = Math.abs(productVolume - effectiveRawVolume);
      if (dv > 100) continue; // hard reject (1L ≠ 50ml mini)
      if (dv <= 5) score += volumeBonus;
      else score -= volumeBonus; // 5..100ml = soft mismatch
    } else if (rawIsMini && !productIsMini) {
      // Competitor is a miniature, our SKU isn't — wrong comparison even
      // if the brand+age+cask match. Frina would see "we charge €50 vs
      // theirs €8" because we're comparing a 700ml to a 50ml.
      continue;
    } else if (productIsMini && !rawIsMini) {
      // Mirror image: our mini against their (assumed-standard) bottle.
      continue;
    } else if (effectiveRawVolume != null && productVolume == null) {
      // Our volume-less names are standard bottles (≈700/750ml). A competitor
      // that states an explicitly NON-standard format is a different SKU:
      //   - 1L+/magnums  ("Chivas Regal 12" ↔ "Chivas Regal 12 1.5L")
      //   - half-bottles / flasks (375ml, 500ml: "Johnnie Walker Red" ↔
      //     "...Red 500ml"; "Taittinger Rose Prestige" ↔ "...375ml").
      // Both undercut on VOLUME, not price, so pricing our 700ml against them
      // made us look overpriced. Standard 600–999ml stays comparable.
      if (effectiveRawVolume >= 1000 || effectiveRawVolume < 600) continue;
      score -= 0.03;
    } else if (productVolume != null && productVolume >= 1000 && effectiveRawVolume == null) {
      continue; // our magnum vs their (assumed-standard) bottle
    }

    // Age is a HARD differentiator: a 12yo and a 25yo Macallan share every
    // significant token except the number. If both sides declare an age and
    // they differ, the bottles are different SKUs even at high text overlap.
    const productAge = index.productAge.get(productId);
    if (rawAge != null && productAge != null && rawAge.age !== productAge.age) {
      continue; // skip this candidate entirely
    }
    // Age on exactly one side: with the bare-number fallback above, a real
    // age statement is parsed from BOTH names of a same-SKU pair, so a
    // keyword-explicit age the other side lacks means a different bottling
    // ("Johnnie Walker 15 Sherry" ≠ "JW Black Label Sherry Finish") — reject.
    // A bare-number-only age is less certain → strong penalty instead.
    if ((rawAge == null) !== (productAge == null)) {
      const declared = rawAge ?? productAge;
      if (declared.explicit) continue;
      score -= 0.25; // bare number on one side only ("Scottish Leader 25" ≠ "Original")
    }

    if (score >= threshold) {
      scored.push({
        productId,
        confidence: Math.min(1, Math.max(0, Math.round(score * 1000) / 1000)),
      });
    }
  }
  scored.sort((a, b) => b.confidence - a.confidence);
  return scored;
}
