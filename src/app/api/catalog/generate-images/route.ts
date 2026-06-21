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
import { generateProductImages, type SlideLabel } from "@/lib/catalog-images";
import { getAuthUser, unauthorized } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// At most one kie.ai job (the scene) polls up to ~230s. Search + rehost adds a bit.
export const maxDuration = 300;

const VALID_SLIDES: SlideLabel[] = ["clean", "scene", "brand"];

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

  const slides = Array.isArray(body.slides)
    ? VALID_SLIDES.filter((s) => body.slides!.includes(s))
    : undefined;

  const result = await generateProductImages(
    { name: p.name, sku: p.sku ?? null, category: p.category ?? null },
    body.productId ?? null,
    { slides: slides?.length ? slides : undefined, sourceRef: body.sourceRef ?? undefined },
  );

  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
}
