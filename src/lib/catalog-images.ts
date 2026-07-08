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
import {
  generateImage,
  generateImageFromRef,
  rehostImage,
  uploadImageBuffer,
  submitKieJob,
  pollKieJob,
} from "@/lib/social-image";
import { findProductSourceImage } from "@/lib/image-search";
import { generateBrandSlide } from "@/lib/brand-logo";
import { sanitizePngForCanvas } from "@/lib/png-sanitize";

/**
 * How the clean studio slide is produced:
 *   "code" (default) — no kie.ai: white-key the found photo's background to pure
 *     white in code, centre the bottle, stamp the badge. Free + instant. Falls
 *     back to "ai" automatically when the source isn't a bottle-on-white.
 *   "ai" — the original behaviour: kie.ai img2img cleans + upscales the source.
 * Flip via env CATALOG_CLEAN_STUDIO_MODE=ai (or change the default here) to fully
 * revert to the AI-only studio. The scene slide is always kie.ai.
 */
const CLEAN_STUDIO_MODE: "code" | "ai" =
  process.env.CATALOG_CLEAN_STUDIO_MODE === "ai" ? "ai" : "code";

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
  // kie/OpenAI PNGs carry a C2PA `caBX` chunk that the pinned @napi-rs/canvas
  // 1.0.0 decoder rejects as "Invalid SVG image". Strip it before decoding so
  // the badge actually composites instead of fail-soft shipping un-badged.
  const base = await loadImage(sanitizePngForCanvas(baseImage));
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

/**
 * Build the clean studio slide from the found product photo WITHOUT kie.ai.
 * White-keys the (white) background to pure white, tight-centres the bottle on a
 * square white canvas, and stamps the DrinkBring badge. Free and instant, but it
 * only works when the source really is a bottle on a light background — returns
 * null when it isn't (corners not white, or nothing got removed), so the caller
 * falls back to the kie.ai studio.
 */
async function composeCleanStudio(srcBuf: Buffer): Promise<Buffer | null> {
  const SIZE = 1254;
  const src = await loadImage(sanitizePngForCanvas(srcBuf));
  const w = src.width;
  const h = src.height;
  if (w < 200 || h < 200) return null;

  const work = createCanvas(w, h);
  const wctx = work.getContext("2d");
  wctx.drawImage(src, 0, 0);
  const id = wctx.getImageData(0, 0, w, h);
  const d = id.data;

  // Bail unless the source is on a light background (white-key can't isolate a
  // bottle from a busy/coloured scene). Require ≥3 of 4 corners near-white.
  const cornerWhite = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return d[i] >= 224 && d[i + 1] >= 224 && d[i + 2] >= 224;
  };
  const whiteCorners =
    [cornerWhite(0, 0), cornerWhite(w - 1, 0), cornerWhite(0, h - 1), cornerWhite(w - 1, h - 1)]
      .filter(Boolean).length;
  if (whiteCorners < 3) return null;

  // Flood near-white inward from the borders → pure white.
  const thr = 230;
  const near = (p: number) => {
    const i = p * 4;
    return d[i] >= thr && d[i + 1] >= thr && d[i + 2] >= thr;
  };
  const vis = new Uint8Array(w * h);
  const st: number[] = [];
  const seed = (x: number, y: number) => {
    const p = y * w + x;
    if (!vis[p] && near(p)) { vis[p] = 1; st.push(p); }
  };
  for (let x = 0; x < w; x++) { seed(x, 0); seed(x, h - 1); }
  for (let y = 0; y < h; y++) { seed(0, y); seed(w - 1, y); }
  while (st.length) {
    const p = st.pop() as number;
    const i = p * 4;
    d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; d[i + 3] = 255;
    const x = p % w;
    const y = (p / w) | 0;
    if (x + 1 < w) { const q = p + 1; if (!vis[q] && near(q)) { vis[q] = 1; st.push(q); } }
    if (x - 1 >= 0) { const q = p - 1; if (!vis[q] && near(q)) { vis[q] = 1; st.push(q); } }
    if (y + 1 < h) { const q = p + w; if (!vis[q] && near(q)) { vis[q] = 1; st.push(q); } }
    if (y - 1 >= 0) { const q = p - w; if (!vis[q] && near(q)) { vis[q] = 1; st.push(q); } }
  }
  wctx.putImageData(id, 0, 0);

  // Bounding box of the remaining (non-white) bottle.
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (!(d[i] >= 250 && d[i + 1] >= 250 && d[i + 2] >= 250)) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  if (bw >= w * 0.985 && bh >= h * 0.985) return null; // nothing removed → bg wasn't white

  const canvas = createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const sc = Math.min((SIZE * 0.84) / bw, (SIZE * 0.84) / bh);
  const dw = bw * sc;
  const dh = bh * sc;
  ctx.drawImage(work, minX, minY, bw, bh, (SIZE - dw) / 2, (SIZE - dh) / 2, dw, dh);

  // DrinkBring badge bottom-right, same circular clip as the AI slides.
  if (fs.existsSync(LOGO_PATH)) {
    const logo = await loadImage(LOGO_PATH);
    const s = Math.round(SIZE * 0.13);
    const pad = Math.round(SIZE * 0.04);
    const bx = SIZE - s - pad;
    const by = SIZE - s - pad;
    const r = s / 2;
    ctx.save();
    ctx.beginPath();
    ctx.arc(bx + r, by + r, r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(logo, bx, by, s, s);
    ctx.restore();
  }
  return canvas.toBuffer("image/png");
}

export type SlideLabel = "clean" | "scene" | "brand";

export type CatalogImagesResult = {
  ok: boolean;
  /** Final durable URLs (Supabase Storage). Length is 1–3; missing entries failed. */
  urls: string[];
  /** Durable URLs keyed by slide — for progressive/partial rendering. */
  slides: Partial<Record<SlideLabel, string>>;
  /** Per-image failure reasons. */
  warnings: string[];
  /** Source reference image found (for diagnostics). */
  sourceImage?: string;
  /** The rehosted reference URL used. Pass back as `sourceRef` to generate the
   *  remaining slides against the SAME source (consistency + skips re-search). */
  refUsed?: string;
  /** Slides that actually cost kie.ai money (scene always; clean when it fell
   *  back from the free code studio). The route meters exactly these. */
  paidSlides: SlideLabel[];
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
 * Generate some or all of a product's 3 slides. `opts.slides` limits which slides
 * to produce (default all three) so the UI can fetch the fast ones (clean + brand)
 * first and the slow AI scene after — `opts.sourceRef` (returned as `refUsed`)
 * lets the second call reuse the SAME source so the slides stay consistent and we
 * don't re-run the image search. Each slide is independent: one failing doesn't
 * block the others (operators can re-click "Регенерирай").
 */
/** True if the URL already points at our public Supabase Storage (so kie.ai can
 *  fetch it). Anything else handed in as a source must be re-hosted first. */
function isOwnStorageUrl(url: string): boolean {
  return url.includes("/storage/v1/object/public/");
}

/** Stable per-product object-key base. When the product isn't in CloudCart yet
 *  (productId null), key off the SKU/slug so a re-click overwrites the same files. */
function catalogKeyBase(
  product: { name: string; sku?: string | null },
  productId?: number | null,
): string {
  const idPart = productId ?? product.sku ?? keyFragment(product.name.trim());
  return `catalog/${idPart}`;
}

/** Resolve a kie-fetchable source ref (a durable Supabase URL): reuse an
 *  own-storage ref as-is, re-host a pasted/foreign one, or search + rehost when
 *  none was given. kie's servers must be able to fetch whatever we pass as the
 *  scene reference, or the render fails with "Image fetch failed". */
async function resolveKieRef(
  product: { name: string; category?: string | null },
  sourceRef: string | undefined,
  keyBase: string,
): Promise<{ externalRef: string; refImageUrl: string } | { error: string }> {
  if (sourceRef) {
    const refImageUrl = isOwnStorageUrl(sourceRef)
      ? sourceRef
      : await rehostImage(sourceRef, `${keyBase}-ref`);
    return { externalRef: sourceRef, refImageUrl };
  }
  const found = await findProductSourceImage(product.name.trim(), product.category);
  if (!found) return { error: "Не намерих източникова снимка. Опитай с по-точно име." };
  return { externalRef: found, refImageUrl: await rehostImage(found, `${keyBase}-ref`) };
}

export async function generateProductImages(
  product: { name: string; sku?: string | null; category?: string | null },
  productId?: number | null,
  opts: { slides?: SlideLabel[]; sourceRef?: string } = {},
): Promise<CatalogImagesResult> {
  const name = product.name.trim();
  if (!name) return { ok: false, urls: [], slides: {}, warnings: [], paidSlides: [], error: "Липсва име на продукт." };

  const want = new Set<SlideLabel>(opts.slides ?? ["clean", "scene", "brand"]);
  const keyBase = catalogKeyBase(product, productId);

  // Source: reuse a ref handed in from an earlier partial call, or find + rehost.
  // The found source is the crisp Bing render (always fetchable); rehosting gives
  // a stable URL we reuse for the code clean-studio AND kie's scene reference.
  const ref = await resolveKieRef(product, opts.sourceRef, keyBase);
  if ("error" in ref) {
    return { ok: false, urls: [], slides: {}, warnings: [], paidSlides: [], error: ref.error };
  }
  const { externalRef, refImageUrl } = ref;

  type SlideResult = { label: SlideLabel; url: string } | { label: SlideLabel; error: string };

  // Slides that actually spent kie.ai money (a successful generateImage call).
  const paid = new Set<SlideLabel>();

  // A kie.ai slide (fallback only now): generate from the reference, rehost, and
  // stamp the badge.
  const kieSlide = async (
    label: Exclude<SlideLabel, "brand">,
    prompt: string,
  ): Promise<SlideResult> => {
    const gen = await generateImage(prompt, { size: "1:1", refImageUrl });
    if ("error" in gen) return { label, error: gen.error };
    paid.add(label); // kie.ai billed one image
    const durable = await rehostImage(gen.url, `${keyBase}-${label}`, {
      transform: stampDrinkBringBadge,
    });
    return { label, url: durable };
  };

  // An AI slide: OpenAI gpt-image-2 primary (reliable, keeps the label/box
  // faithful), kie.ai only as an automatic fallback. Used for the lifestyle scene
  // AND for the clean studio when the free code white-key can't handle the source.
  // Both slides used to ride kie's gpt4o-image reseller, which slows to a crawl
  // and rejects jobs under load ("server busy, queue N") — that's what made the
  // scene fail AND made the clean fallback time out (~230s) on busy sources.
  // gpt-image-2 stamps the badge on upload; the kie fallback stamps it via rehost.
  const aiSlide = async (
    label: Exclude<SlideLabel, "brand">,
    prompt: string,
  ): Promise<SlideResult> => {
    const g = await generateImageFromRef(prompt, `${keyBase}-${label}`, refImageUrl, {
      transform: stampDrinkBringBadge,
    });
    if ("url" in g) {
      paid.add(label); // gpt-image-2 billed one image (~= kie's per-image cost)
      return { label, url: g.url };
    }
    console.warn(`${label} via gpt-image-2 failed (${g.error}); falling back to kie`);
    return kieSlide(label, prompt);
  };

  // Clean studio: code white-key by default (free + instant), with automatic
  // fall-back to an AI studio render when the source isn't a bottle-on-white.
  const cleanSlide = async (): Promise<SlideResult> => {
    if (CLEAN_STUDIO_MODE === "code") {
      try {
        const res = await fetch(refImageUrl);
        if (res.ok) {
          const composed = await composeCleanStudio(Buffer.from(await res.arrayBuffer()));
          if (composed) {
            const url = await uploadImageBuffer(composed, `${keyBase}-clean`);
            if (url) return { label: "clean", url };
          }
        }
      } catch (e) {
        console.warn(`clean studio (code) failed, falling back to AI: ${(e as Error).message}`);
      }
      // composeCleanStudio returned null (busy source) or upload failed → AI.
    }
    return aiSlide("clean", CLEAN_PROMPT);
  };

  const brandSlide = async (): Promise<SlideResult> => {
    // Pass the resolved bottle photo so the brand slide can lift the REAL brand
    // mark off the label when no standalone logo exists (the norm for wineries).
    const b = await generateBrandSlide(name, `${keyBase}-brand`, refImageUrl);
    if ("url" in b) {
      if (b.paid) paid.add("brand"); // gpt-image-2 brand-mark extraction billed one render
      return { label: "brand", url: b.url };
    }
    return { label: "brand", error: b.error };
  };

  // Lifestyle scene: gpt-image-2 primary, kie fallback (see aiSlide).
  const sceneSlide = (): Promise<SlideResult> =>
    aiSlide("scene", buildScenePrompt(pickScene(product.category)));

  // Run only the requested slides, concurrently.
  const jobs: Array<Promise<SlideResult>> = [];
  if (want.has("clean")) jobs.push(cleanSlide());
  if (want.has("scene")) jobs.push(sceneSlide());
  if (want.has("brand")) jobs.push(brandSlide());
  const settled = await Promise.all(jobs);

  const urls: string[] = [];
  const slides: Partial<Record<SlideLabel, string>> = {};
  const warnings: string[] = [];
  for (const r of settled) {
    if ("url" in r) {
      urls.push(r.url);
      slides[r.label] = r.url;
    } else {
      warnings.push(`${r.label}: ${r.error}`);
    }
  }

  return {
    ok: urls.length > 0,
    urls,
    slides,
    warnings,
    sourceImage: externalRef,
    refUsed: refImageUrl,
    paidSlides: [...paid],
    // Surface the real per-slide reasons (e.g. kie "Image fetch failed") so the
    // operator can act, instead of a blind generic message.
    error:
      urls.length === 0
        ? `Снимките не успяха да се генерират.${warnings.length ? ` (${warnings.join("; ")})` : ""}`
        : undefined,
  };
}

/* ---------------------------------------------------------------------------
   Async scene slide.

   The lifestyle scene is a multi-minute kie.ai render — too long to hold one
   request open when kie is loaded. The UI calls `submitCatalogScene` once, then
   polls `pollCatalogScene` until it's ready. The fast clean + brand slides still
   go through generateProductImages synchronously.
--------------------------------------------------------------------------- */

/** Kick off the scene render: resolve a fetchable source, submit the kie job,
 *  and return its id immediately (no waiting). `refUsed` lets a re-poll reuse the
 *  same source; `sourceImage` is the original, for diagnostics. */
export async function submitCatalogScene(
  product: { name: string; sku?: string | null; category?: string | null },
  productId: number | null,
  sourceRef?: string,
): Promise<{ ok: true; taskId: string; refUsed: string; sourceImage: string } | { ok: false; error: string }> {
  const name = product.name.trim();
  if (!name) return { ok: false, error: "Липсва име на продукт." };
  const keyBase = catalogKeyBase(product, productId);
  const ref = await resolveKieRef(product, sourceRef, keyBase);
  if ("error" in ref) return { ok: false, error: ref.error };
  const sub = await submitKieJob(buildScenePrompt(pickScene(product.category)), {
    size: "1:1",
    refImageUrl: ref.refImageUrl,
  });
  if ("error" in sub) return { ok: false, error: sub.error };
  return { ok: true, taskId: sub.taskId, refUsed: ref.refImageUrl, sourceImage: ref.externalRef };
}

/** Poll the scene render once. When kie is done, the result is badged and
 *  re-hosted to durable storage and the final url returned; otherwise `pending`. */
export async function pollCatalogScene(
  product: { name: string; sku?: string | null },
  productId: number | null,
  taskId: string,
): Promise<
  { ok: true; status: "pending" } | { ok: true; status: "ready"; url: string } | { ok: false; error: string }
> {
  const r = await pollKieJob(taskId);
  if ("pending" in r) return { ok: true, status: "pending" };
  if ("error" in r) return { ok: false, error: r.error };
  const keyBase = catalogKeyBase(product, productId);
  const url = await rehostImage(r.url, `${keyBase}-scene`, { transform: stampDrinkBringBadge });
  return { ok: true, status: "ready", url };
}
