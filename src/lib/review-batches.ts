/**
 * Saved sheet-review batches — the „Запази за Фрина" hand-off (db/052).
 *
 * The /catalog/review screen keeps its working state in the browser only. These
 * helpers persist that state so another person (Frina) can open it later from
 * /catalog/queue and approve the products through the same review screen.
 *
 * Writes go through the service-role client: db/052 grants no client write
 * policy, so all inserts/updates/deletes must run server-side. Reads use the
 * same client (server-only pages). Everything degrades to empty/no-op before the
 * migration is applied, matching the posture of activity-log.ts.
 */
import { getSupabaseSystemClient } from "@/lib/supabase/system";
import type { ReviewState } from "@/lib/sheet-review-store";
import { compactGoodsState, isGoodsSheet } from "@/lib/za-redakcia";
import { getSetting, setSetting } from "@/lib/app-settings";

/** One card in Frina's queue — counts only, never the (large) state blob. */
export type ReviewBatchSummary = {
  id: string;
  title: string;
  fileName: string | null;
  note: string | null;
  total: number;
  done: number;
  remaining: number;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
};

/** A batch opened for review — carries the full state to hydrate the screen. */
export type ReviewBatch = {
  id: string;
  title: string;
  fileName: string | null;
  note: string | null;
  state: ReviewState;
  createdAt: string;
  updatedAt: string;
};

async function client() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  try {
    return await getSupabaseSystemClient();
  } catch {
    return null;
  }
}

/** db/052 not applied yet: missing relation. Keeps the feature inert, not broken. */
function isMissing(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (["PGRST205", "42P01"].includes(err.code ?? "")) return true;
  const m = (err.message ?? "").toLowerCase();
  return m.includes("does not exist") || m.includes("schema cache");
}

/**
 * Save a prepared review as a new batch. Returns the new id, or null if the
 * save failed (caller surfaces the error). `createdBy` is the operator's auth
 * user id, for the „подготвил" line on the card.
 */
export async function createReviewBatch(input: {
  title: string;
  fileName: string | null;
  note: string | null;
  state: ReviewState;
  createdBy: string | null;
}): Promise<string | null> {
  const sb = await client();
  if (!sb) return null;
  const { data, error } = await sb
    .from("catalog_review_batches")
    .insert({
      title: input.title,
      file_name: input.fileName,
      note: input.note,
      state: input.state,
      created_by: input.createdBy,
    })
    .select("id")
    .single();
  if (error || !data) {
    if (!isMissing(error)) console.error("createReviewBatch failed:", error?.message);
    return null;
  }
  return (data as { id: string }).id;
}

/** All saved batches, newest first, as lightweight cards (no state blob read). */
export async function listReviewBatches(): Promise<ReviewBatchSummary[]> {
  const sb = await client();
  if (!sb) return [];
  const { data, error } = await sb
    .from("catalog_review_batches")
    .select(
      "id, title, file_name, note, total_count, done_count, remaining_count, created_by, created_at, updated_at",
    )
    .order("created_at", { ascending: false })
    .limit(100);
  if (error || !data) {
    if (!isMissing(error)) console.error("listReviewBatches failed:", error?.message);
    return [];
  }

  type Row = {
    id: string;
    title: string;
    file_name: string | null;
    note: string | null;
    total_count: number;
    done_count: number;
    remaining_count: number;
    created_by: string | null;
    created_at: string;
    updated_at: string;
  };
  const rows = data as unknown as Row[];

  // Resolve the preparer's display name (one query for all distinct actors).
  const ids = Array.from(
    new Set(rows.map((r) => r.created_by).filter((v): v is string => v != null)),
  );
  const names = new Map<string, string>();
  if (ids.length) {
    const { data: profs } = await sb
      .from("profiles")
      .select("user_id, display_name")
      .in("user_id", ids);
    for (const p of (profs ?? []) as { user_id: string; display_name: string | null }[]) {
      if (p.display_name) names.set(p.user_id, p.display_name);
    }
  }

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    fileName: r.file_name,
    note: r.note,
    total: r.total_count,
    done: r.done_count,
    remaining: r.remaining_count,
    createdByName: r.created_by ? (names.get(r.created_by) ?? null) : null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

/** One batch with its full state, or null when not found. */
export async function getReviewBatch(id: string): Promise<ReviewBatch | null> {
  const sb = await client();
  if (!sb) return null;
  const { data, error } = await sb
    .from("catalog_review_batches")
    .select("id, title, file_name, note, state, created_at, updated_at")
    .eq("id", id)
    .maybeSingle();
  if (error || !data) {
    if (error && !isMissing(error)) console.error("getReviewBatch failed:", error.message);
    return null;
  }
  const r = data as unknown as {
    id: string;
    title: string;
    file_name: string | null;
    note: string | null;
    state: ReviewState;
    created_at: string;
    updated_at: string;
  };
  return {
    id: r.id,
    title: r.title,
    fileName: r.file_name,
    note: r.note,
    state: r.state,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** Overwrite a batch's state (Frina's progress). Returns true on success. */
export async function updateReviewBatchState(id: string, state: ReviewState): Promise<boolean> {
  const sb = await client();
  if (!sb) return false;
  const { error } = await sb
    .from("catalog_review_batches")
    .update({ state })
    .eq("id", id);
  if (error && !isMissing(error)) console.error("updateReviewBatchState failed:", error.message);
  return !error;
}

/**
 * app_settings key: a compact copy of the newest goods sheet whose batch was
 * removed. The team removes each batch when it is done, and „За редакция“
 * compares the shop against the newest goods sheet, so without this copy the tab
 * had nothing to compare from the moment the list was cleared (no result was ever
 * stored between 28 Oct and 3 Dec 2026 for exactly that reason).
 */
const KEPT_GOODS_SHEET_KEY = "za_redakcia_sheet";

async function getKeptGoodsSheet(): Promise<ReviewBatch | null> {
  const kept = await getSetting<ReviewBatch>(KEPT_GOODS_SHEET_KEY);
  return kept && Array.isArray(kept.state?.rows) && kept.createdAt ? kept : null;
}

/** Before a goods sheet's batch goes, keep its compact copy (when it is newer
 *  than the copy already kept). Never blocks the removal. */
async function keepGoodsSheetCopy(id: string): Promise<void> {
  const batch = await getReviewBatch(id);
  if (!batch || !isGoodsSheet(batch.state)) return;
  const prev = await getKeptGoodsSheet();
  if (prev && Date.parse(prev.createdAt) >= Date.parse(batch.createdAt)) return;
  const res = await setSetting(KEPT_GOODS_SHEET_KEY, { ...batch, state: compactGoodsState(batch.state) });
  if (!res.ok) console.error("keepGoodsSheetCopy failed:", res.error);
}

/** Remove a batch (finished, or saved by mistake). Returns true on success. */
export async function deleteReviewBatch(id: string): Promise<boolean> {
  const sb = await client();
  if (!sb) return false;
  await keepGoodsSheetCopy(id).catch((e) => console.error("keepGoodsSheetCopy failed:", (e as Error).message));
  const { error } = await sb.from("catalog_review_batches").delete().eq("id", id);
  if (error && !isMissing(error)) console.error("deleteReviewBatch failed:", error.message);
  return !error;
}

/**
 * Total products still awaiting Frina across all batches — the sidebar badge.
 * Reads only the small `remaining_count` int column, so it's cheap enough for
 * every dashboard render (no state blobs transferred).
 */
export async function getReviewQueueRemaining(): Promise<number> {
  const sb = await client();
  if (!sb) return 0;
  const { data, error } = await sb
    .from("catalog_review_batches")
    .select("remaining_count")
    .gt("remaining_count", 0);
  if (error || !data) return 0;
  return (data as { remaining_count: number }[]).reduce(
    (sum, r) => sum + (r.remaining_count || 0),
    0,
  );
}

/** created_at of the newest saved batch, or null. Cheap: no state blob. */
export async function getNewestBatchCreatedAt(): Promise<string | null> {
  const sb = await client();
  if (!sb) return null;
  const { data, error } = await sb
    .from("catalog_review_batches")
    .select("created_at")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return (data as { created_at: string }).created_at;
}

/**
 * The newest batch that is a goods sheet (has products already in the shop),
 * for „За редакция“. Walks the newest batches one state blob at a time and
 * stops at the first hit, so normally only one blob is read. Read-only.
 */
export async function getLatestGoodsSheetBatch(lookback = 15): Promise<ReviewBatch | null> {
  const sb = await client();
  if (!sb) return null;
  const { data, error } = await sb
    .from("catalog_review_batches")
    .select("id")
    .order("created_at", { ascending: false })
    .limit(lookback);
  if (error || !data) {
    if (error && !isMissing(error)) console.error("getLatestGoodsSheetBatch failed:", error.message);
    return null;
  }
  let kept: ReviewBatch | null = null;
  for (const { id } of data as { id: string }[]) {
    const batch = await getReviewBatch(id);
    if (batch && isGoodsSheet(batch.state)) {
      kept = batch;
      break;
    }
  }
  // A removed goods sheet lives on as a compact copy; it wins when it is newer.
  const copy = await getKeptGoodsSheet();
  if (copy && (!kept || Date.parse(copy.createdAt) > Date.parse(kept.createdAt))) return copy;
  return kept;
}
