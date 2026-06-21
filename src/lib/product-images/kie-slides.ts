/**
 * kie.ai (gpt4o-image) slide generators, ported from Valentin's Python pipeline
 * (XYconst/drinkbring-product-catalog · scripts/image-generation).
 *
 *   - generateCleanStudio  → clean white-background studio shot (basis for the
 *     slide-1 reflection). Valentin's `kie_clean.py`, adapted: our source is a
 *     web photo, so we also strip foreign backgrounds / other-retailer marks.
 *   - generateLifestyleScene → category-aware premium bar/scene. His `kie_batch.py`.
 *
 * Both take a PUBLIC source-image URL (kie.ai fetches it as `filesUrl`) and reuse
 * the existing kie.ai client in social-image.ts. The hard rule from his prompts
 * is preserved: never alter, translate or invent label/box text.
 */
import { generateImage } from "@/lib/social-image";

type KieResult = Awaited<ReturnType<typeof generateImage>>;

const isOk = (r: KieResult): r is { url: string } => "url" in r && !!r.url;

/**
 * kie.ai generation is flaky (~10–15% of jobs stall or fail per Valentin), so
 * retry once on a failed/timed-out task — a fresh task usually completes fast.
 */
async function withRetry(fn: () => Promise<KieResult>, tries = 2): Promise<KieResult> {
  let last: KieResult = { error: "kie: not run" };
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (isOk(last)) return last;
  }
  return last;
}

/** Category → lifestyle scene. Keys match the Bulgarian sheet group names. */
const SCENES: Record<string, string> = {
  "Шотландско уиски":
    "moody premium whisky bar, dark polished wood bar top, warm amber backlight, soft golden bokeh of bottles behind, a crystal tumbler with ice and a few water droplets beside it, cinematic shallow depth of field",
  "Американско уиски / Бърбън":
    "rustic American bourbon bar, reclaimed dark wood, warm tungsten glow, smoky atmosphere, a rocks glass with a large ice cube nearby, cinematic depth of field",
  "Руска водка":
    "sleek icy scene, frosted surface with crushed ice and frost vapor, cool blue-white light, minimalist premium look, water droplets, shallow depth of field",
  Джин:
    "fresh botanical scene, juniper branches, citrus slices and herbs on a light marble surface, bright airy daylight, a coupe glass nearby, clean premium look",
  "Коняк и Бренди":
    "warm leather lounge, mahogany side table, soft golden lamp light, a snifter glass nearby, refined cozy atmosphere, shallow depth of field",
  Ликьор:
    "cozy intimate bar nook, warm amber light, dark wood, a glass with ice nearby, soft bokeh, cinematic depth of field",
  Ром:
    "warm tropical tiki bar, weathered wood, golden sunset light, hints of lime and sugar cane, a tumbler with ice nearby, cinematic depth of field",
};

// Head words let us match a free-text sheet category to a scene above.
const SCENE_HEADS: Array<[RegExp, string]> = [
  [/бърбън|американск/i, "Американско уиски / Бърбън"],
  [/уиск/i, "Шотландско уиски"],
  [/водка/i, "Руска водка"],
  [/джин/i, "Джин"],
  [/коняк|бренди/i, "Коняк и Бренди"],
  [/ликьор|ликьр/i, "Ликьор"],
  [/ром/i, "Ром"],
];

const DEFAULT_SCENE =
  "premium bar setting, warm cinematic light, soft bokeh, a glass nearby, shallow depth of field";

function sceneFor(category: string | null): string {
  if (!category) return DEFAULT_SCENE;
  if (SCENES[category]) return SCENES[category];
  for (const [re, key] of SCENE_HEADS) if (re.test(category)) return SCENES[key];
  return DEFAULT_SCENE;
}

/**
 * Slide-1 basis: a clean, pure-white studio cutout. We feed this into the local
 * reflection+badge compositor afterwards.
 */
export async function generateCleanStudio(sourceUrl: string): Promise<KieResult> {
  const prompt =
    "Studio e-commerce product photo of this exact bottle (and its gift box if present) on a pure plain white background, " +
    "product centered, sharp and well lit. Remove any original background, surface, shadow clutter, and any other-retailer " +
    "watermark, sticker or logo overlay, leaving no trace. Keep the bottle shape, liquid colour and the EXACT label and box " +
    "artwork identical to the reference. Do not alter, translate or invent any text. Square 1:1.";
  return withRetry(() => generateImage(prompt, { size: "1:1", refImageUrl: sourceUrl }));
}

/**
 * Slide-3: a category-aware premium lifestyle scene with the real product in it.
 */
export async function generateLifestyleScene(
  sourceUrl: string,
  category: string | null,
): Promise<KieResult> {
  const scene = sceneFor(category);
  const prompt =
    "Photorealistic premium e-commerce lifestyle scene. Take the product (and its box if present) from the reference image " +
    `and place it standing on a surface in a ${scene}. Keep the bottle shape, liquid colour and the EXACT label and box ` +
    "artwork identical to the reference. Do not alter, translate or invent any text. Remove any round sticker or watermark " +
    "from the product. Subtle realistic reflection on the surface. Square 1:1, product centered.";
  return withRetry(() => generateImage(prompt, { size: "1:1", refImageUrl: sourceUrl }));
}
