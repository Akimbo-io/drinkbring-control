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
  "уиски", "водка", "джин", "ром", "ракия", "ракия", "коняк", "бренди",
  "ликьор", "ликьор", "вино", "шампанско", "текила", "вермут", "мастика",
  "анасонлийка", "анасонова", "напитка", "напитки", "малцово", "сингъл",
  "малц", "сингъл-малц", "blended", "blend", "single", "malt", "whisky",
  "whiskey", "vodka", "gin", "rum", "tequila", "cognac", "brandy",
  "liqueur", "wine", "champagne", "scotch", "irish", "japanese",
  "и", "от", "с", "на", "за", "в", "по", "до", "the", "of", "with", "and",
  "old", "year", "years", "old.", "лет", "години", "year-old",
  "години.", "год.", "yo", "y.o", "y.o.",
  "premium", "deluxe", "edition", "limited", "special", "select",
  "reserve", "extra", "fine", "хубаво", "хубава",
  "ml", "мл", "литър", "литра", "литър.", "литра.", "l", "л",
  "abv", "%", "vol.",
  "купи", "сега", "топ", "цена", "drinkbring", "drinkbring.com",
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

/** Tokenize for matching — significant words only. */
function tokenize(name) {
  const normalized = normalize(stripMeasures(name));
  return normalized
    .split(/[\s/\\-]+/)
    .map((w) => w.replace(/^['"-]+|['"-]+$/g, ""))
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

/** Jaccard similarity over token sets. */
function jaccard(aSet, bSet) {
  let inter = 0;
  for (const t of aSet) if (bSet.has(t)) inter += 1;
  const union = aSet.size + bSet.size - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Extract the whisky/spirit age (years) from a product name. We require an
 * adjacent age keyword so we don't pick up vintages (e.g. "2018").
 *
 *   "Macallan 12 Year Old"           → 12
 *   "Macallan 25 г. Old Sherry Oak"  → 25
 *   "Уиски Aberlour 14 years 700ml"  → 14
 *   "Macallan 2025 Edition"          → null   (no age keyword)
 *   "Lagavulin 16y.o."               → 16
 *
 * IMPORTANT: 1-2 digit number only. Three+ digits = volume (cl?) or vintage.
 */
function parseAge(name) {
  if (!name) return null;
  // Bulgarian forms: г., год., години, годишно
  // English forms:   year, years, yr, yrs, y.o., yo
  const m = name.match(
    /\b(\d{1,2})\s*(?:year(?:s)?\b|y\.?\s?o\.?|yr\.?|г\.|год\.|години\b|годишно\b)/i,
  );
  if (m) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n >= 3 && n <= 70) return n;
  }
  return null;
}

/** Gift packs / multi-bottle bundles aren't comparable SKUs — skip them. */
function isBundle(name) {
  if (!name) return false;
  return /\b(gift\s*pack|gift\s*box|пакет|bundle|комплект|2\s*bottles?|miniatures?|миниатюра|подаръчен)\b/i.test(
    name,
  );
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
  return null;
}

/** Build an inverted token index from our products. */
export function buildIndex(products) {
  const index = new Map(); // token → Set<productId>
  const productTokens = new Map(); // productId → Set<token>
  const productVolume = new Map(); // productId → ml | null
  const productAge = new Map(); // productId → years | null
  for (const p of products) {
    const tokens = new Set(tokenize(p.name));
    productTokens.set(p.id, tokens);
    productVolume.set(p.id, parseVolumeMl(p.name));
    productAge.set(p.id, parseAge(p.name));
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
  return { index, productTokens, productVolume, productAge, tokenWeight };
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
  // 0.55 raised from 0.45 — at 0.45 borderline cases slip in (e.g. "Saint Remy
  // XO" brandy matching "Saint James XO" rum). We'd rather lose a few real
  // matches than ship comparisons Frina has to argue with.
  const threshold = opts.threshold ?? 0.55;
  const volumeBonus = opts.volumeBonus ?? 0.15;

  // Skip gift packs / multi-bottle bundles outright — they aren't comparable
  // to a single-bottle SKU on our side.
  if (isBundle(rawName)) return [];

  const rawTokens = new Set(tokenize(rawName));
  if (rawTokens.size < 2) return [];

  const rawAge = parseAge(rawName);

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
    if (distinctiveShared < 2) continue;

    // Volume match — crucial for picking the 700ml flagship over a 50ml mini.
    // If both sides know their volume AND they differ by more than 100ml,
    // these aren't the same SKU — reject outright. The earlier soft penalty
    // let a 1L bottle match a 50ml miniature when text was nearly identical.
    const productVolume = index.productVolume.get(productId);
    const productIsMini = /\b(?:50|100)\s*(?:ml|мл)\b|миниатюра|mini|мини/i.test(
      products.find((p) => p.id === productId)?.name ?? "",
    );
    const rawIsMini = rawVolumeMl != null && rawVolumeMl <= 100;

    if (productVolume != null && rawVolumeMl != null) {
      const dv = Math.abs(productVolume - rawVolumeMl);
      if (dv > 100) continue; // hard reject (1L ≠ 50ml mini)
      if (dv <= 5) score += volumeBonus;
      else score -= volumeBonus; // 5..100ml = soft mismatch
    } else if (rawIsMini && !productIsMini) {
      // Competitor is a miniature, our SKU isn't — wrong comparison even
      // if the brand+age+cask match. Frina would see "we charge 50лв vs
      // theirs 8лв" because we're comparing a 700ml to a 50ml.
      continue;
    } else if (rawVolumeMl != null && productVolume == null) {
      score -= 0.03;
    }

    // Age is a HARD differentiator: a 12yo and a 25yo Macallan share every
    // significant token except the number. If both sides declare an age and
    // they differ, the bottles are different SKUs even at high text overlap.
    const productAge = index.productAge.get(productId);
    if (rawAge != null && productAge != null && rawAge !== productAge) {
      continue; // skip this candidate entirely
    }
    // One side has an age, the other doesn't → mild penalty (less certain).
    if ((rawAge == null) !== (productAge == null)) {
      score -= 0.08;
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
