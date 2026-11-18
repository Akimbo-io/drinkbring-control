/**
 * POST /api/catalog/generate-images
 *
 * 3-image kie.ai pipeline for a single freshly-imported catalog row. Source
 * photo is auto-found via DDG image search (rows have no image yet). The 3
 * outputs match Valentin's slide design: clean white + lifestyle scene +
 * close-up. Re-hosted to durable Supabase Storage so URLs survive kie.ai's
 * temporary CDN.
 *
 * Body: { product: { name, sku?, category? }, productId? }
 * Returns: { ok, urls, warnings, sourceImage, error? }
 */
import { NextResponse } from "next/server";
import {
  generateProductImages,
  submitCatalogScene,
  pollCatalogScene,
  type SlideLabel,
} from "@/lib/catalog-images";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { canAfford, insufficientCredits, recordUsage } from "@/lib/credits";
import { costOfUsd, UNIT_USD } from "@/lib/credits/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// At most one kie.ai job (the scene) polls up to ~230s. Search + rehost adds a bit.
export const maxDuration = 300;

const VALID_SLIDES: SlideLabel[] = ["clean", "scene", "brand"];

// Per-AI-image charge. The "scene" slide spends an AI render (kie.ai, or
// gpt-image-2 first when CATALOG_AI_PROVIDER=openai); "clean" spends one too whenever the free code studio
// can't handle the source photo and falls back to kie (generateProductImages
// reports which slides actually did via paidSlides). A medium gpt-image-2 render
// costs about the same as one kie image, so this per-image rate still holds.
// Metering these stops the route escaping the credit gate + zero-balance block
// the other AI routes enforce.
const KIE_IMAGE_CHARGE = costOfUsd(UNIT_USD.kieImage);

function recordCatalogImages(count: number, productId: number | null, name: string) {
  if (count <= 0) return Promise.resolve();
  return recordUsage({
    action: "catalog.image",
    credits: KIE_IMAGE_CHARGE.credits * count,
    rawUsd: KIE_IMAGE_CHARGE.rawUsd * count,
    rawEur: KIE_IMAGE_CHARGE.rawEur * count,
    entityType: "product",
    entityId: productId,
    entityLabel: name,
    metadata: { images: count },
  });
}

type Body = {
  product?: {
    name?: string;
    sku?: string | null;
    category?: string | null;
  };
  productId?: number | null;
  /** Which slides to generate (default all). Lets the UI fetch fast slides first. */
  slides?: string[];
  /** Reuse a source ref from an earlier partial call (keeps slides consistent). */
  sourceRef?: string;
  /** "scene-submit" fires the async scene job; "scene-poll" checks it. Omitted =
   *  the synchronous fast-slides path (clean + brand). */
  mode?: "scene-submit" | "scene-poll";
  /** kie task id, required for mode "scene-poll". */
  taskId?: string;
};

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const p = body.product ?? {};
  if (!p.name?.trim()) {
    return NextResponse.json({ error: "Липсва име на продукт." }, { status: 400 });
  }
  const product = { name: p.name, sku: p.sku ?? null, category: p.category ?? null };

  // Async scene: fire the kie job, or poll it. The client drives the polling
  // across short requests, so a multi-minute render never times out a request.
  // This is what the review screen uses for the Сцена slide (src/lib/scene-poll.ts):
  // kie.ai only, no OpenAI attempt. Billing: gated once on submit, charged once
  // on the poll that first returns a paid "ready" (the client stops polling there).
  if (body.mode === "scene-submit") {
    // Gate before firing the paid kie job; record only when it lands (scene-poll).
    const gate = await canAfford(KIE_IMAGE_CHARGE.credits);
    if (!gate.ok) return insufficientCredits(gate);
    const r = await submitCatalogScene(product, body.productId ?? null, body.sourceRef ?? undefined);
    return NextResponse.json(r, { status: r.ok ? 200 : 502 });
  }
  if (body.mode === "scene-poll") {
    if (!body.taskId) {
      return NextResponse.json({ ok: false, error: "Липсва taskId." }, { status: 400 });
    }
    const r = await pollCatalogScene(product, body.productId ?? null, body.taskId);
    // Charge once, when a PAID render completes (not on every pending poll, and
    // not for the free code-composited glossy scene, which reports paid:false).
    if (r.ok && r.status === "ready" && r.paid) {
      await recordCatalogImages(1, body.productId ?? null, product.name);
    }
    return NextResponse.json(r, { status: r.ok ? 200 : 502 });
  }

  // Synchronous slides. Normalize the requested list ONCE: an empty/all-invalid
  // list means "no explicit selection" (undefined), which generateProductImages
  // treats as all three slides — including the paid scene. Deriving the gate and
  // the pipeline arg from the same value stops a `slides:[]` body from skipping
  // canAfford while still rendering (and being billed for) the scene.
  const filtered = Array.isArray(body.slides)
    ? VALID_SLIDES.filter((s) => body.slides!.includes(s))
    : undefined;
  const effectiveSlides = filtered && filtered.length ? filtered : undefined;

  // Worst case, "clean" (via AI fallback), "scene", AND "brand" (the gpt-image-2
  // brand-mark extraction, used when no standalone logo exists) each spend one AI
  // render, so gate for every AI-capable slide requested.
  const requested = effectiveSlides ?? (["clean", "scene", "brand"] as const);
  const aiCapable = requested.filter(
    (s) => s === "clean" || s === "scene" || s === "brand",
  ).length;
  if (aiCapable > 0) {
    const gate = await canAfford(KIE_IMAGE_CHARGE.credits * aiCapable);
    if (!gate.ok) return insufficientCredits(gate);
  }

  const result = await generateProductImages(product, body.productId ?? null, {
    slides: effectiveSlides,
    sourceRef: body.sourceRef ?? undefined,
  });

  // Record exactly the slides that actually spent kie.ai money (scene always;
  // clean only when it fell back from the free code studio).
  if (result.ok && result.paidSlides.length > 0) {
    await recordCatalogImages(result.paidSlides.length, body.productId ?? null, product.name);
  }

  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
}
