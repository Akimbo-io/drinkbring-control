/**
 * Map a Microinvest sheet group (e.g. "АЛКОХОЛ/1.УИСКИ") to a CloudCart
 * category id.
 *
 * CloudCart requires every product to have a category on create, but Frina's
 * export only gives a free-text group string, not an id. We match the group's
 * leaf token against the live category tree (fetched 2026-06-14, 115 cats) and
 * fall back to the generic "Алкохолни напитки" bucket so a create never fails
 * for lack of a category. Products land as drafts, so Valentin can re-file any
 * that land in a parent bucket when he adds images.
 *
 * Ids verified against the live store:
 *   243 Уиски · 254 Водка · 264 Вино · 290 Джин · 292 Ракия · 294 Ром ·
 *   295 Текила/Мескал · 296 Узо · 297 Ликьор · 298 Коняк и Бренди ·
 *   299 Мента · 300 Мастика · 283 Шампанско · 286 Просеко · 447 БИРА ·
 *   501 Бренди · 502 Алкохолни напитки (catch-all)
 */

const DEFAULT_CATEGORY_ID = 502; // "Алкохолни напитки" — generic alcohol bucket

// First match wins, so order more-specific keywords before broader ones.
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
  ["шампан", 283],
  ["просеко", 286],
  ["вино", 264],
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

/** Resolve a sheet category/group to a CloudCart category id (never null). */
export function resolveCategoryId(group: string | null): number {
  if (!group) return DEFAULT_CATEGORY_ID;
  const l = leaf(group);
  for (const [keyword, id] of RULES) {
    if (l.includes(keyword)) return id;
  }
  return DEFAULT_CATEGORY_ID;
}
