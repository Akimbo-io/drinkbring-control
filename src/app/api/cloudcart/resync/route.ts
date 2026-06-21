/**
 * POST /api/cloudcart/resync
 *
 * "Resync now" — manual refresh from CloudCart into Supabase. Wraps the shared
 * async generator in `src/lib/cloudcart-sync.ts` and streams NDJSON.
 *
 *   curl -X POST localhost:3000/api/cloudcart/resync
 *
 * Body (optional): `{ "limit": 3 }` to stop after N pages (smoke test).
 */
import { runCloudcartSync } from "@/lib/cloudcart-sync";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300; // Vercel Hobby cap. Full 3060-row resync runs from CLI.

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  let body: { limit?: number } = {};
  try {
    body = await req.json();
  } catch {
    // empty body is fine
  }
  const limit = body.limit != null ? Math.max(1, Math.floor(body.limit)) : undefined;

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (obj: unknown) =>
        controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
      try {
        for await (const ev of runCloudcartSync({ limit })) {
          send(ev);
        }
        await logActivity({
          action: "catalog.resync",
          entityType: "catalog",
          entityLabel: "Ръчна синхронизация с CloudCart",
          status: "synced",
        });
      } catch (e) {
        send({ event: "error", message: (e as Error).message });
      }
      controller.close();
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
