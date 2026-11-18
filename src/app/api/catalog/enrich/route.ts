/**
 * POST /api/catalog/enrich
 *
 * Streams NDJSON. Picks up to `limit` products where ai_description IS NULL
 * (recent products only: changed in the window or in stock, see product-window.ts),
 * runs Claude over each, writes back via the RPC. Designed to be safe to call
 * repeatedly from a cron — it's a no-op once everything has a description.
 *
 * Pass `urls: [...]` to REGENERATE specific products instead (overwrites
 * their existing ai_description — e.g. after a prompt upgrade).
 *
 * Per product: a best-effort Google-Autocomplete pass supplies real Bulgarian
 * search phrases the model may weave in (~1s on top of the ~10s Claude call).
 *
 *   curl -X POST localhost:3000/api/catalog/enrich -d '{"limit": 20}'
 *
 * Events emitted (one per line):
 *   {"event":"start", "total": N}
 *   {"event":"progress", "done": K, "total": N, "ok": true, "sku": "...", "name": "..."}
 *   {"event":"progress", "done": K, "total": N, "ok": false, "error": "...", "sku":...}
 *   {"event":"done", "ok": K, "failed": F}
 */
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { generateAiDescription, mineProductKeywords } from "@/lib/ai-enrichment";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { canAfford, insufficientCredits, recordUsage } from "@/lib/credits";
import { costOfUsd, RAW_USD } from "@/lib/credits/pricing";
import { startJob, finishJob, failJob } from "@/lib/jobs";
import { RECENT_PRODUCT_SELECT, isRecentProduct, type ProductRecency } from "@/lib/product-window";
import { getProductWindowMonths } from "@/lib/product-window-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300; // Vercel Hobby cap. For big enrich runs use the CLI script.

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

type Row = {
  url: string;
  sku: string | null;
  name: string;
  category: string | null;
  brand_name: string | null;
  description: string | null;
};

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  let body: { limit?: number; urls?: string[]; job_id?: string } = {};
  try {
    body = await req.json();
  } catch {
    // empty body is fine; treat as defaults
  }
  const limit = Math.min(Math.max(body.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const urls = Array.isArray(body.urls)
    ? body.urls.map(String).filter(Boolean).slice(0, MAX_LIMIT)
    : null;
  const jobId =
    typeof body.job_id === "string" && body.job_id.length > 0 ? body.job_id : null;

  let supabase: Awaited<ReturnType<typeof getSupabaseServerClient>>;
  try {
    supabase = await getSupabaseServerClient();
  } catch (e) {
    return new Response(
      JSON.stringify({ error: `Supabase not configured: ${(e as Error).message}` }),
      { status: 500 },
    );
  }

  // Targeted regeneration (urls given) overwrites the named products as asked.
  // Default mode fills gaps, but only for products inside the recent-product
  // window (changed in the last N months or in stock, src/lib/product-window.ts):
  // the bot must not spend AI credits on old, sold-out records. Paged so old
  // rows at the front of the name order can't starve the batch.
  let queue: Row[] = [];
  if (urls) {
    const { data: rows, error: pickErr } = await supabase
      .from("products")
      .select("url, sku, name, category, brand_name, description")
      .in("url", urls)
      .order("name", { ascending: true })
      .limit(limit);
    if (pickErr) {
      return new Response(
        JSON.stringify({ error: `failed to pick products: ${pickErr.message}` }),
        { status: 500 },
      );
    }
    queue = (rows ?? []) as Row[];
  } else {
    const months = await getProductWindowMonths();
    const PAGE = 500;
    for (let from = 0; queue.length < limit; from += PAGE) {
      const { data: rows, error: pickErr } = await supabase
        .from("products")
        .select(`url, sku, name, category, brand_name, description, ${RECENT_PRODUCT_SELECT}`)
        .is("ai_description", null)
        .order("name", { ascending: true })
        .range(from, from + PAGE - 1);
      if (pickErr) {
        return new Response(
          JSON.stringify({ error: `failed to pick products: ${pickErr.message}` }),
          { status: 500 },
        );
      }
      const page = (rows ?? []) as unknown as Array<Row & ProductRecency>;
      for (const r of page) {
        if (queue.length >= limit) break;
        if (isRecentProduct(r, { months })) {
          queue.push({
            url: r.url,
            sku: r.sku,
            name: r.name,
            category: r.category,
            brand_name: r.brand_name,
            description: r.description,
          });
        }
      }
      if (page.length < PAGE) break;
    }
  }

  // Pre-flight against the worst case (every queued product). The batch is
  // charged as one debit at the end, on the ACTUAL successful count, so the
  // per-item rounding never inflates a large run.
  if (queue.length > 0) {
    const estimate = costOfUsd(queue.length * RAW_USD["product.description"]);
    const gate = await canAfford(estimate.credits);
    if (!gate.ok) return insufficientCredits(gate);
  }

  if (jobId) {
    await startJob({
      id: jobId,
      kind: "catalog.enrich",
      label: "Обогатявам описания",
      entityType: "catalog",
    });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (obj: unknown) =>
        controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
      send({ event: "start", total: queue.length });
      if (queue.length === 0) {
        if (jobId) await finishJob({ id: jobId, status: "ready", result: { count: 0 } });
        send({ event: "done", ok: 0, failed: 0 });
        controller.close();
        return;
      }

      let ok = 0;
      let failed = 0;
      try {
      for (let i = 0; i < queue.length; i++) {
        const p = queue[i];
        try {
          const keywords = await mineProductKeywords(p.name, p.brand_name, p.category);
          const copy = await generateAiDescription({
            name: p.name,
            category: p.category,
            brand_name: p.brand_name,
            original_description: p.description,
            keywords,
            sku: p.sku,
          });
          const { error: saveErr } = await supabase.rpc(
            "products_save_ai_description",
            { p_url: p.url, p_text: copy.description, p_subheading: copy.subheading },
          );
          if (saveErr) throw new Error(`save: ${saveErr.message}`);
          ok += 1;
          send({
            event: "progress",
            done: i + 1,
            total: queue.length,
            ok: true,
            sku: p.sku,
            name: p.name,
          });
        } catch (e) {
          failed += 1;
          send({
            event: "progress",
            done: i + 1,
            total: queue.length,
            ok: false,
            sku: p.sku,
            name: p.name,
            error: (e as Error).message.slice(0, 200),
          });
        }
      }

      await logActivity({
        action: "catalog.enrich",
        entityType: "catalog",
        entityLabel: urls ? `${ok} описания (регенерация)` : `${ok} нови описания`,
        status: "generated",
        metadata: { ok, failed, total: queue.length, mode: urls ? "regenerate" : "fill" },
      });
      // One debit for the whole batch, on the actual successful count.
      if (ok > 0) {
        const charge = costOfUsd(ok * RAW_USD["product.description"]);
        await recordUsage({
          action: "product.description",
          credits: charge.credits,
          rawUsd: charge.rawUsd,
          rawEur: charge.rawEur,
          entityType: "catalog",
          entityLabel: `${ok} описания`,
          metadata: { products: ok, failed, mode: urls ? "regenerate" : "fill" },
        });
      }
      if (jobId) await finishJob({ id: jobId, status: "ready", result: { count: ok } });
      send({ event: "done", ok, failed });
      controller.close();
      } catch (e) {
        // Job-tracked runs end gracefully (failJob + a done event carrying the
        // error) so the sidebar card clears. Untracked runs keep the original
        // behavior of erroring the stream, so the no-job_id path is unchanged.
        if (jobId) {
          await failJob(jobId, (e as Error).message);
          send({ event: "done", ok, failed, error: (e as Error).message.slice(0, 200) });
          controller.close();
        } else {
          controller.error(e as Error);
        }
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
