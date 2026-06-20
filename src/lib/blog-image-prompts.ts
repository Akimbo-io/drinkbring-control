/**
 * Pure prompt construction for blog images. No DB / network imports — kept
 * separate from social-image.ts (which makes the API calls) so the prompt
 * logic is unit-testable in isolation.
 *
 * Design (docs/superpowers/specs/2026-06-20-blog-theme-driven-images-design.md):
 *   - cover  → atmospheric MOOD scene + room for a composited title (no bottles)
 *   - body   → themed scene that can feature the REAL bottles (via refs)
 *   - scenes come from Claude (doc.thumbnail_scene / doc.body_scene); when absent
 *     we fall back to a per-cluster scene so old posts still look themed.
 */

/** Fallback scenes keyed by the 5 blog clusters (lowercased). Used only when
 *  Claude did not supply a scene. Lifestyle-leaning, not bare product shots. */
const CLUSTER_SCENE: Record<string, string> = {
  "уиски":
    "a warm whisky-tasting setting — amber drams in crystal glasses, a decanter and soft low light on a wooden bar",
  "вино и пенливо":
    "an inviting wine moment — open bottles and filled glasses on a sunlit table with grapes and linen",
  "коктейли":
    "a lively cocktail-bar scene — two vibrant cocktails with fresh citrus, mint and ice, a bartender's shaker and tools nearby",
  "подаръци и поводи":
    "a festive gifting scene — a premium bottle in an elegant gift box with a satin ribbon, warm celebratory light",
  "шоколад и съчетания":
    "an indulgent pairing scene — fine chocolate squares beside a glass of wine on a dark elegant surface",
};

const DEFAULT_SCENE =
  "an inviting, styled bar setting with premium bottles and glassware in warm, bright natural light";

function fallbackScene(cluster: string | null): string {
  return CLUSTER_SCENE[(cluster ?? "").toLowerCase().trim()] ?? DEFAULT_SCENE;
}

// People are allowed (user decision) but steered toward candid, well-formed output.
const PEOPLE_CLAUSE =
  "People are welcome when they suit the scene (a bartender mid-pour, guests enjoying the moment); " +
  "render them candidly and naturally, with well-formed hands and faces, never posed or staring at the camera. ";

const NO_TEXT_CLAUSE =
  "Absolutely no text, letters, words, captions, watermarks or logos anywhere in the image.";

// Keep the lower-left clear so lib/blog-cover can composite the title there.
const CLEAN_PLATE =
  "Keep the lower-left third of the frame calm and uncluttered (simpler background, gentle shadow) " +
  "so a title caption can be overlaid there later. ";

export type BlogPromptOpts = { scene?: string | null; hasRefs?: boolean };

/** In-article BODY image. Themed scene; with refs, the real bottles are heroes. */
export function buildBlogHeroPrompt(
  title: string,
  cluster: string | null,
  opts: BlogPromptOpts = {},
): string {
  const scene = opts.scene?.trim() || fallbackScene(cluster);
  const bottles = opts.hasRefs
    ? "Feature the exact bottles shown in the reference product images as the heroes of the scene — " +
      "render their labels, shapes and colours faithfully. "
    : "";
  return (
    `Premium editorial photograph for a drinks-magazine article: "${title}". ` +
    `Scene: ${scene}. ` +
    bottles +
    PEOPLE_CLAUSE +
    "Lighting: bright, soft, natural; airy editorial exposure, not dark or moody. " +
    "Camera: 85mm-equivalent, f/2.8, shallow depth of field. " +
    "Style: premium lifestyle photography, Harrods food-and-drink catalogue quality. " +
    NO_TEXT_CLAUSE
  );
}

/** Listing/social COVER. Pure mood scene (no product refs); title composited later. */
export function buildBlogThumbnailPrompt(
  title: string,
  cluster: string | null,
  opts: BlogPromptOpts = {},
): string {
  const scene = opts.scene?.trim() || fallbackScene(cluster);
  return (
    `Eye-catching cover photograph for a premium drinks-magazine article: "${title}". ` +
    `Scene: ${scene}. ` +
    PEOPLE_CLAUSE +
    "Lighting: warm, inviting, magazine-cover quality; rich but bright. " +
    CLEAN_PLATE +
    NO_TEXT_CLAUSE
  );
}
