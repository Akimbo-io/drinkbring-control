/**
 * Per-product image generation for newly-imported catalog rows.
 *
 * Ports Valentin's 3-slide spec from drinkbring-product-catalog/scripts/
 * image-generation/README.md. Three images per product, generated in parallel:
 *
 *   1. Clean white studio shot with DrinkBring badge stamped (kie_clean.py)
 *   2. Brand logo on white with DrinkBring badge (Valentin spec'd this but
 *      never built it — see lib/brand-logo.ts; uses Clearbit + Claude-haiku
 *      to derive the brand domain, no kie.ai cost)
 *   3. Category-aware lifestyle scene (kie_batch.py)
 *
 * The source `filesUrl` for slides 1 & 3 is found via DuckDuckGo image search
 * since sheet-uploaded products have no photo yet. kie.ai keeps the bottle/box
 * artwork intact when fed a real reference image, so the prompt is faithful
 * only as long as DDG found a real bottle photo. Results are re-hosted to the
 * durable Supabase `media` bucket so URLs survive kie.ai's temporary CDN.
 */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import path from "node:path";
import fs from "node:fs";
import { generateImage, rehostImage } from "@/lib/social-image";
import { findProductSourceImage } from "@/lib/image-search";
import { generateBrandSlide } from "@/lib/brand-logo";

const LOGO_PATH = path.join(process.cwd(), "public/brand/drinkbring-logo.png");

/**
 * Stamp the DrinkBring badge bottom-right on any AI-generated slide.
 *
 * The kie.ai prompts ask the model to REMOVE any existing sticker so we don't
 * end up with two stickers; we then composite a fresh, sharp one back on top
 * here so the final image is reliably on-brand. The badge PNG is a black-
 * square mark, so we clip to the inscribed circle the way blog-cover.ts does,
 * dropping the black corners. Errors are logged but do NOT fall back to the
 * untouched plate — that's what was hiding the missing-badge bug. If the badge
 * file is missing the operator should see it loudly, not get unbranded shots.
 */
async function stampDrinkBringBadge(baseImage: Buffer): Promise<Buffer> {
  if (!fs.existsSync(LOGO_PATH)) {
    throw new Error(`DrinkBring badge missing at ${LOGO_PATH}`);
  }
  const base = await loadImage(baseImage);
  const canvas = createCanvas(base.width, base.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(base, 0, 0);

  const logo = await loadImage(LOGO_PATH);
  const short = Math.min(base.width, base.height);
  const logoSize = Math.round(short * 0.13);
  const padding = Math.round(short * 0.04);
  const lx = base.width - logoSize - padding;
  const ly = base.height - logoSize - padding;
  const r = logoSize / 2;

  ctx.save();
  ctx.beginPath();
  ctx.arc(lx + r, ly + r, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(logo, lx, ly, logoSize, logoSize);
  ctx.restore();

  return canvas.toBuffer("image/png");
}

/** Lifted verbatim from Valentin's kie_batch.py SCENES dict. */
const SCENES: Record<string, string> = {
  "Шотландско уиски":
    "moody premium whisky bar, dark polished wood bar top, warm amber backlight, soft golden bokeh of bottles behind, a crystal tumbler with ice and a few water droplets beside it, cinematic shallow depth of field",
  "Американско уиски / Бърбън":
    "rustic American bourbon bar, reclaimed dark wood, warm tungsten glow, smoky atmosphere, a rocks glass with a large ice cube nearby, cinematic depth of field",
  "Руска водка":
    "sleek icy scene, frosted surface with crushed ice and frost vapor, cool blue-white light, minimalist premium look, water droplets, shallow depth of field",
  "Джин":
    "fresh botanical scene, juniper branches, citrus slices and herbs on a light marble surface, bright airy daylight, a coupe glass nearby, clean premium look",
  "Коняк и Бренди":
    "warm leather lounge, mahogany side table, soft golden lamp light, a snifter glass nearby, refined cozy atmosphere, shallow depth of field",
  "Ликьор":
    "cozy intimate bar nook, warm amber light, dark wood, a glass with ice nearby, soft bokeh, cinematic depth of field",
  "Ром":
    "warm tropical tiki bar, weathered wood, golden sunset light, hints of lime and sugar cane, a tumbler with ice nearby, cinematic depth of field",
};
const DEFAULT_SCENE =
  "premium bar setting, warm cinematic light, soft bokeh, a glass nearby, shallow depth of field";

/** Loose category fallback so "Уиски" (no qualifier) still maps to a scene. */
function pickScene(category: string | null | undefined): string {
  if (!category) return DEFAULT_SCENE;
  if (SCENES[category]) return SCENES[category];
  const c = category.toLowerCase();
  if (c.includes("уиски") && c.includes("бърбън")) return SCENES["Американско уиски / Бърбън"];
  if (c.includes("уиски")) return SCENES["Шотландско уиски"];
  if (c.includes("водка")) return SCENES["Руска водка"];
  if (c.includes("джин") || c.includes("gin")) return SCENES["Джин"];
  if (c.includes("коняк") || c.includes("бренди")) return SCENES["Коняк и Бренди"];
  if (c.includes("ликьор")) return SCENES["Ликьор"];
  if (c.includes("ром") || c.includes("rum")) return SCENES["Ром"];
  return DEFAULT_SCENE;
}

const CLEAN_PROMPT =
  "Remove the round DrinkBring sticker/watermark from this product photo completely, leaving no trace. " +
  "Keep the bottle and its gift box (if present) exactly as they are: same shape, same liquid colour, " +
  "and the EXACT label and box artwork unchanged. Do not alter, translate or invent any text. " +
  "Plain pure white background, product centered, sharp studio product photo. Square 1:1.";

function buildScenePrompt(scene: string): string {
  return (
    "Photorealistic premium e-commerce lifestyle scene. Take the product (and its box if present) from the " +
    `reference image and place it standing on a surface in a ${scene}. Keep the bottle shape, liquid colour and ` +
    "the EXACT label and box artwork identical to the reference. Do not alter, translate or invent any text. " +
    "Remove any round sticker or watermark from the product. Subtle realistic reflection on the surface. " +
    "Square 1:1, product centered."
  );
}

export type CatalogImagesResult = {
  ok: boolean;
  /** Final durable URLs (Supabase Storage). Length is 1–3; missing entries failed. */
  urls: string[];
  /** Per-image failure reasons, parallel to expected order. */
  warnings: string[];
  /** Source reference image we passed to kie.ai (for diagnostics). */
  sourceImage?: string;
  error?: string;
};

/**
 * Slug-safe lowercase ASCII fragment for the Storage object key. The same
 * product name (re-clicked) reuses the same key + `upsert: true` so the URL is
 * stable and re-generations overwrite the old image (rehostImage adds a `?v=`
 * cache-buster so the operator sees the fresh result immediately).
 */
function keyFragment(name: string): string {
  const lower = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "");
  return (
    lower
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "product"
  );
}

/**
 * Generate the 3-image set for a product, in parallel. Always tries all 3 even
 * when one fails — operators can re-click "Регенерирай" per-row if needed.
 */
export async function generateProductImages(
  product: { name: string; sku?: string | null; category?: string | null },
  productId?: number | null,
): Promise<CatalogImagesResult> {
  const name = product.name.trim();
  if (!name) return { ok: false, urls: [], warnings: [], error: "Липсва име на продукт." };

  const refImageUrl = await findProductSourceImage(name, product.category);
  if (!refImageUrl) {
    return {
      ok: false,
      urls: [],
      warnings: [],
      error: "Не намерих източникова снимка. Опитай с по-точно име.",
    };
  }

  const scene = pickScene(product.category);
  // Stable per-product object-key base. When the operator hasn't created the
  // product in CloudCart yet (productId null), key off the SKU/slug so a
  // re-click before approval still overwrites the same files.
  const idPart = productId ?? product.sku ?? keyFragment(name);
  const keyBase = `catalog/${idPart}`;

  type SlideLabel = "clean" | "scene" | "brand";
  type SlideResult = { label: SlideLabel; url: string } | { label: SlideLabel; error: string };
  type KieJob = {
    label: Exclude<SlideLabel, "brand">;
    prompt: string;
    key: string;
    transform?: (buf: Buffer) => Promise<Buffer>;
  };
  // Both AI-generated slides get the DrinkBring badge stamped via code after
  // generation (not via the prompt — the model can't be trusted to draw the
  // exact mark, so prompts ask it to REMOVE any sticker and we add one here).
  const kieJobs: KieJob[] = [
    {
      label: "clean",
      prompt: CLEAN_PROMPT,
      key: `${keyBase}-clean`,
      transform: stampDrinkBringBadge,
    },
    {
      label: "scene",
      prompt: buildScenePrompt(scene),
      key: `${keyBase}-scene`,
      transform: stampDrinkBringBadge,
    },
  ];

  // Run kie.ai jobs (clean + lifestyle scene) in parallel with the local
  // brand-logo composition. Brand has no kie.ai cost — it's a Clearbit fetch
  // + canvas composite — so it can't fail for capacity reasons even when kie
  // is having a bad day.
  const [kieSettled, brand] = await Promise.all([
    Promise.all(
      kieJobs.map(async (j): Promise<SlideResult> => {
        const gen = await generateImage(j.prompt, { size: "1:1", refImageUrl });
        if ("error" in gen) return { label: j.label, error: gen.error };
        const durable = await rehostImage(gen.url, j.key, { transform: j.transform });
        return { label: j.label, url: durable };
      }),
    ),
    generateBrandSlide(name, `${keyBase}-brand`),
  ]);
  const settled: SlideResult[] = [
    ...kieSettled,
    "url" in brand
      ? { label: "brand", url: brand.url }
      : { label: "brand", error: brand.error },
  ];

  const urls: string[] = [];
  const warnings: string[] = [];
  for (const r of settled) {
    if ("url" in r) urls.push(r.url);
    else warnings.push(`${r.label}: ${r.error}`);
  }

  return {
    ok: urls.length > 0,
    urls,
    warnings,
    sourceImage: refImageUrl,
    error: urls.length === 0 ? "Всичките три снимки не успяха да се генерират." : undefined,
  };
}
