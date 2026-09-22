/**
 * Map a sheet group / wine type (+ optional country) to a CloudCart category id.
 *
 * CloudCart requires every product to have a category on create, but the sheets
 * only give a free-text type/group string, not an id. We match it against the
 * live category tree (115 cats) and fall back to the generic "Алкохолни напитки"
 * bucket so a create never fails. Products land as drafts, so Valentin can
 * re-file any that miss.
 *
 * Wine offers carry a type column (Бяло / Червено / Розе / Спуманте…) plus a
 * country, so wines resolve into the rich Вино sub-tree, refined by country for
 * reds and whites (e.g. French white → 277 "Френско бяло вино").
 *
 * Ids verified against the live store (2026-06-29):
 *   Spirits — 243 Уиски · 254 Водка · 290 Джин · 292 Ракия · 294 Ром ·
 *     295 Текила/Мескал · 296 Узо · 297 Ликьор · 298 Коняк и Бренди ·
 *     299 Мента · 300 Мастика · 447 БИРА · 502 Алкохолни напитки (catch-all)
 *   Wine — 264 Вино (parent) · 265 Червено · 276 Бяло · 280 Розе · 283 Шампанско
 *     286 Просеко · 288 Спуманте · 291 Фризанте · 293 Десертно · 452 Оранжево
 *   Red by country  — 267 FR · 274 IT · 275 ES · 438 BG · 441 AU · 444 CL
 *   White by country — 277 FR · 278 IT · 279 ES · 499 PT · 500 DE
 */

const DEFAULT_CATEGORY_ID = 502; // "Алкохолни напитки" — generic alcohol bucket
// "Пури" — cigars/cigarillos/tobacco (catalog-only). The shop had NO such
// category on 2026-09-22 (GET /categories/477 → 404, nothing named „пур…“),
// so it must be created in CloudCart admin first and its id set in the env;
// 477 is the id the July branch assumed and is kept only as the fallback.
const CIGAR_CATEGORY_ID = Number(process.env.CLOUDCART_CIGAR_CATEGORY_ID) || 477;

const WINE_PARENT = 264;
const RED_PARENT = 265;
const WHITE_PARENT = 276;
const RED_BY_COUNTRY: Record<string, number> = { fr: 267, it: 274, es: 275, bg: 438, au: 441, cl: 444 };
const WHITE_BY_COUNTRY: Record<string, number> = { fr: 277, it: 278, es: 279, pt: 499, de: 500 };

// Map a free-text country to the 2-letter code used in the *_BY_COUNTRY tables.
const COUNTRY_CODES: Array<[RegExp, string]> = [
  [/франц|france|french/i, "fr"],
  [/итал|italy|italian/i, "it"],
  [/испан|spain|spanish/i, "es"],
  [/португал|portug/i, "pt"],
  [/герман|немск|german/i, "de"],
  [/бълг|bulgar/i, "bg"],
  [/австрал|austral/i, "au"],
  [/чили|chile/i, "cl"],
];

function countryCode(country: string | null | undefined): string | null {
  if (!country) return null;
  for (const [re, code] of COUNTRY_CODES) if (re.test(country)) return code;
  return null;
}

// Spirit + beer rules (first match wins) — used when the type isn't a wine.
// Order more-specific keywords before broader ones.
const RULES: Array<[keyword: string, categoryId: number]> = [
  ["уиск", 243],
  ["бърбън", 251],
  ["водка", 254],
  ["джин", 290],
  ["ракия", 292],
  ["текила", 295],
  ["мескал", 295],
  ["узо", 296],
  ["ликьор", 297],
  ["коняк", 298],
  ["бренди", 298],
  ["мастика", 300],
  ["мента", 299],
  ["бира", 447],
  ["пиво", 447],
  ["ром", 294], // last among spirits: short token, keep below longer keywords
];

/**
 * Reduce a group string to its leaf, lowercased: "АЛКОХОЛ/1.УИСКИ" → "уиски".
 * Takes the segment after the last "/", strips a leading "N." ordering prefix.
 */
function leaf(group: string): string {
  const seg = group.split("/").pop() ?? group;
  return seg.replace(/^\s*\d+\s*[.\-)]\s*/, "").trim().toLowerCase();
}

/** Resolve a group/type STRING (already lowercased) to a category id, or null. */
function matchCategoryText(l: string, cc: string | null): number | null {
  // Cigars, cigarillos and pipe tobacco — the catalog-only "Пури" section.
  // Checked first: it is neither wine nor spirit and must not fall through.
  if (/пур/.test(l)) return CIGAR_CATEGORY_ID;

  // Wine types — checked before the spirit rules.
  if (/червен/.test(l)) return (cc && RED_BY_COUNTRY[cc]) || RED_PARENT;
  if (/бял/.test(l)) return (cc && WHITE_BY_COUNTRY[cc]) || WHITE_PARENT;
  if (/розе|ros[eé]/.test(l)) return 280;
  if (/спуман|spumante/.test(l)) return 288;
  if (/фризан|ламбруско|lambrusco|frizz/.test(l)) return 291;
  if (/просек|prosecco/.test(l)) return 286;
  if (/шампан|champagne/.test(l)) return 283;
  if (/десерт/.test(l)) return 293;
  if (/оранж/.test(l)) return 452;

  for (const [keyword, id] of RULES) {
    if (l.includes(keyword)) return id;
  }

  // A bare "вино" with no specific type still belongs in the wine parent.
  if (/вино|wine/.test(l)) return WINE_PARENT;

  return null;
}

// English/Latin product-name tokens → same ids as RULES (offer sheets often
// carry Latin names like "Gin Hendrick's" with no group column at all).
const NAME_RULES_LATIN: Array<[re: RegExp, categoryId: number]> = [
  [/\bwhisk(?:y|ey)\b|\bbourbon\b/, 243],
  [/\bvodka\b/, 254],
  [/\bgin\b/, 290],
  [/\btequila\b/, 295],
  [/\bmezcal\b/, 295],
  [/\bliqueur\b/, 297],
  [/\bcognac\b|\bbrandy\b|\barmagnac\b/, 298],
  [/\brum\b/, 294],
  [/\bbeer\b/, 447],
];

/**
 * Detect a category from the PRODUCT NAME — the fallback when the sheet has no
 * usable group/type column. Spirit keywords must start at a word boundary so
 * "ром" never fires inside "аромат"/"промоция"; wine words are matched with the
 * same patterns the group path uses, but the ambiguous colours (червено/бяло/
 * десертно) only count when "вино" itself also appears in the name.
 */
function matchCategoryName(name: string, cc: string | null): number | null {
  const n = ` ${name.toLowerCase()} `;

  // Unambiguous wine types can stand alone in a name ("Розе Château de Berne…").
  if (/[^а-яa-zё]розе[^а-яa-zё]|\bros[eé]\b/.test(n)) return 280;
  if (/спуман|spumante/.test(n)) return 288;
  if (/фризан|ламбруско|lambrusco|frizz/.test(n)) return 291;
  if (/просек|prosecco/.test(n)) return 286;
  if (/шампан|champagne/.test(n)) return 283;

  // Colour words are wine only when the name says "вино" too ("Червено вино …").
  if (/вино|\bwine\b/.test(n)) {
    if (/червен|\brouge\b|\brosso\b|\btinto\b|\bred\b/.test(n))
      return (cc && RED_BY_COUNTRY[cc]) || RED_PARENT;
    if (/бял|\bblanc\b|\bbianco\b|\bblanco\b|\bwhite\b/.test(n))
      return (cc && WHITE_BY_COUNTRY[cc]) || WHITE_PARENT;
    if (/десерт/.test(n)) return 293;
    if (/оранж/.test(n)) return 452;
    return WINE_PARENT;
  }

  // Spirits: the Cyrillic keyword must start at a word boundary (start of name
  // or a non-letter before it), so short tokens can't fire mid-word.
  for (const [keyword, id] of RULES) {
    if (new RegExp(`[^а-яa-zё]${keyword}`).test(n)) return id;
  }
  for (const [re, id] of NAME_RULES_LATIN) {
    if (re.test(n)) return id;
  }

  return null;
}

/**
 * Resolve a sheet category/group (+ optional country) to a CloudCart category id
 * (never null). Wine types map into the rich Вино tree, refined by country for
 * reds/whites; spirits use the flat rule list. When the group column is missing
 * or unrecognised, the PRODUCT NAME is scanned as a fallback (sheets without a
 * Вид/Група column used to dump everything into the generic bucket). Anything
 * still unrecognised lands in "Алкохолни напитки" so a create never fails.
 */
export function resolveCategoryId(
  group: string | null,
  country?: string | null,
  name?: string | null,
): number {
  const cc = countryCode(country);

  if (group) {
    const fromGroup = matchCategoryText(leaf(group), cc);
    if (fromGroup != null) return fromGroup;
  }

  if (name) {
    const fromName = matchCategoryName(name, cc);
    if (fromName != null) return fromName;
  }

  return DEFAULT_CATEGORY_ID;
}

/* ---------------------------------------------------------------------------
   Category prefix for PRODUCT NAMES — the live-catalog naming convention.

   Frina's products lead with the Bulgarian type word before the (usually
   Latin) brand name: „Водка Pepesza Tommy Gun“, „Уиски Aberlour 12“,
   „Бяло вино Manzanos Castillo“ (verified across 800 live products,
   2026-07-11). Names that already start in Cyrillic (Bulgarian rakia brands,
   already-prefixed rows) are left alone — that also matches the live data,
   where „Стара Соколова“ carries no „Ракия“ prefix.
--------------------------------------------------------------------------- */

/** Category-NAME pattern → the type word the product name should lead with.
 *  First match wins; more specific wine types come before the generic „Вино“.
 *  Works for every category in the tree (country variants like „Френско бяло
 *  вино“ contain the type words), so it holds even for operator-picked leaves. */
const NAME_PREFIX_RULES: Array<[re: RegExp, prefix: string]> = [
  [/уиски|бърбън/i, "Уиски"],
  [/водка/i, "Водка"],
  [/червено вино/i, "Червено вино"],
  [/бяло вино/i, "Бяло вино"],
  [/оранжево/i, "Оранжево вино"],
  [/десертно вино/i, "Десертно вино"],
  [/розе/i, "Розе"],
  [/шампанско/i, "Шампанско"],
  [/просеко/i, "Просеко"],
  [/спуманте/i, "Спуманте"],
  [/фризанте/i, "Фризанте"],
  // NB: no \b here — JS word boundaries are ASCII-only and never fire around
  // Cyrillic letters, so these two are anchored explicitly instead.
  [/^вино$/i, "Вино"], // the generic parent only — never „Порто и Шери“ etc.
  [/джин/i, "Джин"],
  [/ракия/i, "Ракия"],
  [/(^|[^а-яё])ром([^а-яё]|$)/i, "Ром"],
  [/узо/i, "Узо"],
  [/ликьор/i, "Ликьор"],
  [/мастика/i, "Мастика"],
  [/мента/i, "Мента"],
  [/бира/i, "Бира"],
];

/**
 * The Bulgarian type word a product name should lead with, derived from its
 * CloudCart CATEGORY name, or null when the category has no clear type
 * (Порто и Шери, За подарък, Други, the generic Алкохолни напитки bucket…).
 * Mixed categories are split by the product name: Коняк и Бренди → Бренди when
 * the name says brandy/armagnac (else Коняк), Текила и Мескал → Мескал when
 * the name says mezcal (else Текила).
 */
export function categoryNamePrefix(
  categoryName: string | null | undefined,
  productName: string,
): string | null {
  if (!categoryName) return null;
  if (/коняк|бренди/i.test(categoryName)) {
    return /brandy|armagnac|бренди|арманяк/i.test(productName) ? "Бренди" : "Коняк";
  }
  if (/текила|мескал/i.test(categoryName)) {
    return /mezcal|мескал/i.test(productName) ? "Мескал" : "Текила";
  }
  for (const [re, prefix] of NAME_PREFIX_RULES) {
    if (re.test(categoryName)) return prefix;
  }
  return null;
}

/**
 * Prefix a product name with its category type word, live-catalog style:
 * „Beluga Noble 700ml“ + Водка → „Водка Beluga Noble 700ml“. No-ops when the
 * category gives no prefix or the name already starts in Cyrillic (it either
 * carries a prefix already or is a Bulgarian brand that the live catalog
 * leaves bare).
 */
export function applyCategoryNamePrefix(
  name: string,
  categoryName: string | null | undefined,
): string {
  const trimmed = name.trim();
  if (!trimmed || /^[А-Яа-яЁё]/.test(trimmed)) return name;
  const prefix = categoryNamePrefix(categoryName, trimmed);
  return prefix ? `${prefix} ${trimmed}` : name;
}

/**
 * Ensure a SUBHEADING (CloudCart short_description) leads with its category type
 * word. Unlike applyCategoryNamePrefix — which no-ops on Cyrillic-leading text,
 * the right call for the mostly-Latin title — the subheading is Cyrillic by
 * construction („Тунайт Блъд Ориндж 1 л 40%“), so here we ALWAYS prepend the
 * word unless the line already leads with it:
 *   „Тунайт Блъд Ориндж 1 л 40%“ + Водка → „Водка Тунайт Блъд Ориндж 1 л 40%“
 *   „Водка Белуга 1 Л 40 %“        + Водка → unchanged (already leads with it)
 * No-ops when the category gives no clear type word or the subheading is blank.
 * The productName only steers the mixed Коняк/Бренди + Текила/Мескал split.
 */
export function applySubheadingCategoryPrefix(
  subheading: string,
  categoryName: string | null | undefined,
  productName: string,
): string {
  const trimmed = subheading.trim();
  if (!trimmed) return subheading;
  const prefix = categoryNamePrefix(categoryName, productName);
  if (!prefix) return subheading;
  const low = trimmed.toLowerCase();
  const pl = prefix.toLowerCase();
  if (low === pl || low.startsWith(`${pl} `)) return trimmed; // already leads with it
  return `${prefix} ${trimmed}`;
}
