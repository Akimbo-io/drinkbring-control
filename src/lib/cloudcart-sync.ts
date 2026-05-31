/**
 * Shared sync engine used by both:
 *   - `scripts/sync-cloudcart.mjs`  (CLI / cron)
 *   - `/api/cloudcart/resync`       (the "Resync now" button on /settings)
 *
 * Async generator: yields one event per side-effect so callers can stream
 * progress without having to know the inner loop. Same event shape as the
 * studio + enrich endpoints — `start`, `progress`, `done`, `error`.
 *
 * Idempotent. Matches products on `url`. Preserves ai_description.
 */
import {
  listProducts,
  indexIncluded,
  toProductRow,
} from "@/lib/cloudcart";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export type SyncEvent =
  | { event: "start"; total: number; pages: number; pageSize: number }
  | {
      event: "progress";
      page: number;
      pages: number;
      processed: number;
      total: number;
      upserted: number;
      skipped: number;
    }
  | {
      event: "done";
      processed: number;
      upserted: number;
      skipped: number;
      durationMs: number;
    }
  | { event: "error"; message: string };

const PAGE_SIZE = 100; // CloudCart caps at 100

async function upsertBatch(rows: unknown[]): Promise<number> {
  const sb = await getSupabaseServerClient();
  const { data, error } = await sb.rpc("products_cloudcart_upsert", {
    p_rows: rows,
  });
  if (error) throw new Error(`Supabase RPC: ${error.message}`);
  return Number(data) || rows.length;
}

export async function* runCloudcartSync(opts: {
  limit?: number; // stop after N pages
  startedAt?: number;
}): AsyncGenerator<SyncEvent> {
  const startedAt = opts.startedAt ?? Date.now();
  try {
    const first = await listProducts({ page: 1, pageSize: PAGE_SIZE });
    const total = first.meta?.page?.total ?? 0;
    const lastPage = first.meta?.page?.["last-page"] ?? 1;
    const pages = opts.limit ? Math.min(lastPage, opts.limit) : lastPage;

    yield { event: "start", total, pages, pageSize: PAGE_SIZE };

    let processed = 0;
    let upserted = 0;
    let skipped = 0;

    const handlePage = async (json: typeof first): Promise<void> => {
      const ix = indexIncluded(json.included);
      const rows: unknown[] = [];
      for (const p of json.data) {
        const r = toProductRow(p, ix);
        if (r) rows.push(r);
        else skipped += 1;
      }
      if (rows.length > 0) {
        const n = await upsertBatch(rows);
        upserted += n;
      }
      processed += json.data.length;
    };

    await handlePage(first);
    yield {
      event: "progress",
      page: 1,
      pages,
      processed,
      total,
      upserted,
      skipped,
    };

    for (let p = 2; p <= pages; p++) {
      const json = await listProducts({ page: p, pageSize: PAGE_SIZE });
      await handlePage(json);
      yield {
        event: "progress",
        page: p,
        pages,
        processed,
        total,
        upserted,
        skipped,
      };
    }

    yield {
      event: "done",
      processed,
      upserted,
      skipped,
      durationMs: Date.now() - startedAt,
    };
  } catch (e) {
    yield { event: "error", message: (e as Error).message };
  }
}
