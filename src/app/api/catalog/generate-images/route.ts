/**
 * POST /api/catalog/generate-images
 *
 * Runs the per-product 3-slide image pipeline for ONE product and streams NDJSON
 * progress so the review panel can light up each slide as it lands. Images are
 * generated into our `media` bucket only — nothing is pushed to the live shop.
 *
 * Body: { name, sku?, category?, brand?, sourceUrl? }
 *   - sourceUrl (optional): a manually pasted/uploaded source photo. When absent,
 *     the pipeline auto-searches by name (needs SERPAPI_API_KEY).
 *
 * Events emitted (one JSON object per line):
 *   {"event":"step", "step":"source|slide1|slide2|slide3", "status":"start|ok|skip|error",
 *    "url"?, "message"?, "confidence"?}
 *   {"event":"done", "source", "sourceConfidence", "slides":{...}, "warnings":[...]}
 */
import { generateProductImages } from "@/lib/product-images/pipeline";
import { getAuthUser, unauthorized } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300; // two kie.ai generations run in parallel, well under the cap

type Body = {
  name?: string;
  sku?: string | null;
  category?: string | null;
  brand?: string | null;
  sourceUrl?: string | null;
};

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON." }), { status: 400 });
  }
  if (!body.name?.trim()) {
    return new Response(JSON.stringify({ error: "Липсва име на продукт." }), { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (obj: unknown) =>
        controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
      try {
        const result = await generateProductImages(
          {
            name: body.name!.trim(),
            sku: body.sku ?? null,
            category: body.category ?? null,
            brand: body.brand ?? null,
            sourceUrl: body.sourceUrl ?? null,
          },
          (e) => send({ event: "step", ...e }),
        );
        send({ event: "done", ...result });
      } catch (e) {
        send({ event: "done", source: null, sourceConfidence: null, slides: {}, warnings: [(e as Error).message] });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
