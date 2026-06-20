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
import { generateProductImages } from "@/lib/catalog-images";
import { getAuthUser, unauthorized } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// 3 parallel kie.ai jobs; each polls up to ~240s. Search + rehost adds a bit.
export const maxDuration = 300;

type Body = {
  product?: {
    name?: string;
    sku?: string | null;
    category?: string | null;
  };
  productId?: number | null;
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

  const result = await generateProductImages(
    { name: p.name, sku: p.sku ?? null, category: p.category ?? null },
    body.productId ?? null,
  );

  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
}
