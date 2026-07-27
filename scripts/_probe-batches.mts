/**
 * Read-only: list saved catalog review batches and, for each, how many rows
 * still need a description. Tells us whether the operator's 190-product batch
 * is already parked on the server (so we can fill copy) or still browser-only.
 *
 *   npx tsx --env-file=.env scripts/_probe-batches.mts
 */
import { createClient } from "@supabase/supabase-js";
import type { ReviewState } from "../src/lib/sheet-review-store";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}
const sb = createClient(url, key);

const { data, error } = await sb
  .from("catalog_review_batches")
  .select("id, title, file_name, note, total_count, done_count, remaining_count, state, created_at, updated_at")
  .order("created_at", { ascending: false })
  .limit(50);

if (error) {
  console.error("query failed:", error.message);
  process.exit(1);
}

const rows = (data ?? []) as Array<{
  id: string;
  title: string;
  file_name: string | null;
  note: string | null;
  total_count: number;
  done_count: number;
  remaining_count: number;
  state: ReviewState;
  created_at: string;
  updated_at: string;
}>;

console.log(`${rows.length} saved batch(es)\n`);
for (const r of rows) {
  const st = r.state;
  const total = st?.rows?.length ?? 0;
  const noDesc = (st?.rows ?? []).filter((x) => !x.description?.trim() && x.status !== "created").length;
  const created = (st?.rows ?? []).filter((x) => x.status === "created").length;
  const withImages = (st?.rows ?? []).filter(
    (x) => x.imageSlots && Object.values(x.imageSlots).some(Boolean),
  ).length;
  console.log(`• ${r.title}`);
  console.log(`  id=${r.id}`);
  console.log(`  file=${r.file_name ?? "-"}  created=${r.created_at}  updated=${r.updated_at}`);
  console.log(`  counts col: total=${r.total_count} done=${r.done_count} remaining=${r.remaining_count}`);
  console.log(`  state.rows=${total}  no-description=${noDesc}  created=${created}  with-images=${withImages}`);
  console.log("");
}
