/**
 * Per-product image pipeline: source photo → Valentin's 3-slide set.
 *
 *   source (auto SerpAPI search + vision check, or a manual URL)
 *     → rehost to our storage so kie.ai/canvas can fetch it reliably
 *     → kie.ai clean studio  ─┐ (parallel)
 *     → kie.ai lifestyle scene┘
 *     → slide 1: reflection + badge (local canvas, from the clean shot)
 *     → slide 2: brand logo (Brandfetch, optional)
 *     → slide 3: the lifestyle scene
 *
 * Everything lands in the public `media` bucket under catalog/<slug>/… and is
 * returned as durable URLs. Images stay in OUR app for review — nothing is
 * pushed to the live shop here.
 *
 * Progress is reported through onProgress so the API route can stream it.
 */
import { generateImage, rehostImage } from "@/lib/social-image";
import { findSourceImage } from "@/lib/product-images/source-search";
import { generateCleanStudio, generateLifestyleScene } from "@/lib/product-images/kie-slides";
import { buildReflectionSlide } from "@/lib/product-images/reflection";
import { buildBrandLogoSlide } from "@/lib/product-images/brand-logo";
import { fetchImageBuffer, uploadImageBuffer, keySlug } from "@/lib/product-images/storage";

export type SlideStep = "source" | "slide1" | "slide2" | "slide3";
export type StepStatus = "start" | "ok" | "skip" | "error";

export type ProgressEvent = {
  step: SlideStep;
  status: StepStatus;
  url?: string;
  message?: string;
  confidence?: number | null;
};

export type ProductImagesInput = {
  name: string;
  sku?: string | null;
  category?: string | null;
  brand?: string | null;
  /** Manual override: a source photo URL the operator pasted/uploaded. */
  sourceUrl?: string | null;
};

export type ProductImagesResult = {
  source: string | null;
  sourceConfidence: number | null;
  slides: { slide1?: string; slide2?: string; slide3?: string };
  warnings: string[];
};

type Kie = Awaited<ReturnType<typeof generateImage>>;
const isOk = (r: Kie): r is { url: string } => "url" in r && !!r.url;

export async function generateProductImages(
  input: ProductImagesInput,
  onProgress: (e: ProgressEvent) => void = () => {},
): Promise<ProductImagesResult> {
  const warnings: string[] = [];
  const slides: ProductImagesResult["slides"] = {};
  const base = `catalog/${keySlug(input.sku || input.name)}`;

  /* 1. Resolve the source photo. ---------------------------------------- */
  onProgress({ step: "source", status: "start" });
  let source = input.sourceUrl?.trim() || null;
  let confidence: number | null = null;
  if (!source) {
    const found = await findSourceImage({ name: input.name });
    if (found) {
      source = found.url;
      confidence = found.confidence;
    }
  }
  if (!source) {
    onProgress({
      step: "source",
      status: "error",
      message: "Няма източник. Добави SERPAPI ключ или постави снимка ръчно.",
    });
    return { source: null, sourceConfidence: null, slides, warnings: ["no source image"] };
  }
  // Rehost so kie.ai (filesUrl) and the canvas step always have a fetchable URL,
  // and so the chosen source is preserved even if the original link rots.
  const sourceHosted = await rehostImage(source, `${base}/source`);
  onProgress({ step: "source", status: "ok", url: sourceHosted, confidence });

  /* 2. kie.ai clean + scene in parallel (both derive from the source). --- */
  onProgress({ step: "slide1", status: "start" });
  onProgress({ step: "slide3", status: "start" });
  const [cleanRes, sceneRes] = await Promise.all([
    generateCleanStudio(sourceHosted),
    generateLifestyleScene(sourceHosted, input.category ?? null),
  ]);

  /* 3. Slide 1: reflection + badge from the clean shot. ------------------ */
  if (isOk(cleanRes)) {
    try {
      // MERGE CLEANUP (blog-generation-fixes): that branch adds a `transform`
      // hook to rehostImage. Once merged, this fetch→build→upload trio collapses
      // to one call:
      //   await rehostImage(cleanRes.url, `${base}/slide1`, { transform: buildReflectionSlide })
      const cleanHosted = await rehostImage(cleanRes.url, `${base}/clean`);
      const cleanBuf = await fetchImageBuffer(cleanHosted);
      const reflBuf = await buildReflectionSlide(cleanBuf);
      const url = await uploadImageBuffer(reflBuf, `${base}/slide1`);
      if (url) {
        slides.slide1 = url;
        onProgress({ step: "slide1", status: "ok", url });
      } else {
        onProgress({ step: "slide1", status: "error", message: "storage не е конфигуриран" });
      }
    } catch (e) {
      const msg = (e as Error).message;
      warnings.push(`slide1: ${msg}`);
      onProgress({ step: "slide1", status: "error", message: msg });
    }
  } else {
    warnings.push(`clean: ${cleanRes.error}`);
    onProgress({ step: "slide1", status: "error", message: cleanRes.error });
  }

  /* 4. Slide 3: the lifestyle scene. ------------------------------------- */
  if (isOk(sceneRes)) {
    const url = await rehostImage(sceneRes.url, `${base}/slide3`);
    slides.slide3 = url;
    onProgress({ step: "slide3", status: "ok", url });
  } else {
    warnings.push(`scene: ${sceneRes.error}`);
    onProgress({ step: "slide3", status: "error", message: sceneRes.error });
  }

  /* 5. Slide 2: brand logo (optional). ----------------------------------- */
  onProgress({ step: "slide2", status: "start" });
  try {
    const logoBuf = await buildBrandLogoSlide({ brand: input.brand ?? null });
    if (logoBuf) {
      const url = await uploadImageBuffer(logoBuf, `${base}/slide2`);
      if (url) {
        slides.slide2 = url;
        onProgress({ step: "slide2", status: "ok", url });
      } else {
        onProgress({ step: "slide2", status: "skip", message: "storage не е конфигуриран" });
      }
    } else {
      onProgress({ step: "slide2", status: "skip", message: "нужен е Brandfetch ключ / марка" });
    }
  } catch (e) {
    onProgress({ step: "slide2", status: "skip", message: (e as Error).message });
  }

  return { source: sourceHosted, sourceConfidence: confidence, slides, warnings };
}
