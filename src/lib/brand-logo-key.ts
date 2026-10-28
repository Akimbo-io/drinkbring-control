/**
 * Pure helpers for the operator-uploaded brand logos (no canvas, no Supabase),
 * so the matching rules can be unit-tested without any environment.
 *
 * An uploaded logo lives at `brand-logos/<slug>.png` in the `media` bucket, one
 * file per brand. The slug comes from the SAME brand label the brand slide
 * resolves for a product (see resolveBrandLabel in brand-logo.ts): the Claude
 * brand extract ("Johnnie Walker"), else the code-derived producer label. So a
 * logo uploaded once from any Johnnie Walker row is found again for every other
 * Johnnie Walker row.
 */

/** Storage folder (inside the `media` bucket) holding one PNG per brand. */
export const BRAND_LOGO_DIR = "brand-logos";

// Bulgarian streamlined transliteration (+ the few Russian-only letters), so a
// brand typed fully in Cyrillic („Джони Уокър") still gets a usable key.
const CYR: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh", з: "z", и: "i", й: "y",
  к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u",
  ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sht", ъ: "a", ь: "y", ю: "yu", я: "ya",
  ё: "e", э: "e", ы: "y",
};

/**
 * Stable ASCII slug for a brand label: "Jack Daniel's" → "jack-daniels",
 * "Moët & Chandon" → "moet-chandon", "Джони Уокър" → "dzhoni-uokar".
 * Apostrophes are dropped (not turned into a dash) so "Daniel's" and "Daniels"
 * land on the same file. Returns "" when nothing usable is left.
 */
export function brandLogoSlug(label: string | null | undefined): string {
  return slugify(label).slice(0, 60).replace(/-+$/g, "");
}

function slugify(text: string | null | undefined): string {
  const lower = (text ?? "").toLowerCase();
  const latin = [...lower].map((ch) => CYR[ch] ?? ch).join("");
  return latin
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // combining accents left by NFKD (Moët → Moet)
    .replace(/['’‘`´]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Object key for a brand's uploaded logo. */
export function brandLogoKey(slug: string): string {
  return `${BRAND_LOGO_DIR}/${slug}.png`;
}

/**
 * Which uploaded logo (if any) belongs to this product. `files` are the object
 * names in the brand-logos folder ("johnnie-walker.png"). Order:
 *   1. exact match on the Claude-extracted brand,
 *   2. exact match on the label the slide falls back to (code-derived producer),
 *   3. an uploaded brand whose slug appears as whole words inside the product
 *      name ("johnnie-walker" inside "uiski-johnnie-walker-black-label-0-7l"),
 *      longest first. This catches the case where the brand extract is missing
 *      or worded differently on another instance. Brands shorter than 4
 *      characters are skipped here so a tiny slug can't hit half the catalog.
 * Returns the file name to load, or null.
 */
export function pickUploadedLogoFile(
  files: readonly string[],
  c: { brand?: string | null; label?: string | null; productName?: string | null },
): string | null {
  const bySlug = new Map<string, string>();
  for (const f of files) {
    const m = /^([a-z0-9-]+)\.png$/.exec(f);
    if (m) bySlug.set(m[1], f);
  }
  if (bySlug.size === 0) return null;

  for (const cand of [c.brand, c.label]) {
    const s = brandLogoSlug(cand);
    if (s && bySlug.has(s)) return bySlug.get(s)!;
  }

  // Not truncated: the brand can sit late in a long listing name.
  const name = slugify(c.productName);
  if (!name) return null;
  const padded = `-${name}-`;
  let best: string | null = null;
  for (const s of bySlug.keys()) {
    if (s.length < 4) continue;
    if (padded.includes(`-${s}-`) && (!best || s.length > best.length)) best = s;
  }
  return best ? bySlug.get(best)! : null;
}
