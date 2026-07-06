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

// The lifestyle "scene" slide is the guaranteed kie.ai spend (clean/brand are
// code-composited). Meter that one image so this route stops escaping the
// credit gate + zero-balance block the other AI routes enforce.
const SCENE_CHARGE = costOfUsd(UNIT_USD.kieImage);

function recordScene(productId: number | null, name: string) {
  return recordUsage({
    action: "catalog.image",
    credits: SCENE_CHARGE.credits,
    rawUsd: SCENE_CHARGE.rawUsd,
    rawEur: SCENE_CHARGE.rawEur,
    entityType: "product",
    entityId: productId,
    entityLabel: name,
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
  if (body.mode === "scene-submit") {
    // Gate before firing the paid kie job; record only when it lands (scene-poll).
    const gate = await canAfford(SCENE_CHARGE.credits);
    if (!gate.ok) return insufficientCredits(gate);
    const r = await submitCatalogScene(product, body.productId ?? null, body.sourceRef ?? undefined);
    return NextResponse.json(r, { status: r.ok ? 200 : 502 });
  }
  if (body.mode === "scene-poll") {
    if (!body.taskId) {
      return NextResponse.json({ ok: false, error: "Липсва taskId." }, { status: 400 });
    }
    const r = await pollCatalogScene(product, body.productId ?? null, body.taskId);
    // Charge once, when the render actually completes (not on every pending poll).
    if (r.ok && r.status === "ready") await recordScene(body.productId ?? null, product.name);
    return NextResponse.json(r, { status: r.ok ? 200 : 502 });
  }

  // Synchronous slides. Default (no explicit list) generates all three, which
  // includes the paid scene; an explicit list may or may not.
  const slides = Array.isArray(body.slides)
    ? VALID_SLIDES.filter((s) => body.slides!.includes(s))
    : undefined;
  const willRenderScene = !slides || slides.includes("scene");

  if (willRenderScene) {
    const gate = await canAfford(SCENE_CHARGE.credits);
    if (!gate.ok) return insufficientCredits(gate);
  }

  const result = await generateProductImages(product, body.productId ?? null, {
    slides: slides?.length ? slides : undefined,
    sourceRef: body.sourceRef ?? undefined,
  });

  // Record only if the paid scene slide actually came back.
  if (result.ok && result.slides?.scene) {
    await recordScene(body.productId ?? null, product.name);
  }

  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
}
