/**
 * Clear the resolved imageIssues flags on the batch (all 7 flagged problems have
 * been regenerated + eyeballed). Leaves everything else untouched.
 *
 *   npx tsx scripts/_clear-fixed-flags.mts
 */
import fs from "node:fs";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}

const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient();
if (!sb) { console.error("no service role key"); process.exit(1); }

const { data: batch, error } = await sb
  .from("catalog_review_batches").select("state").eq("id", BATCH_ID).single();
if (error || !batch) { console.error("load failed", error?.message); process.exit(1); }
// deno-lint-ignore no-explicit-any
const state = (batch as { state: any }).state;
const rows: Array<{ sku: string | null; name: string; imageIssues?: Record<string, string> }> = state.rows;

let cleared = 0;
for (const r of rows) {
  if (r.imageIssues && Object.keys(r.imageIssues).length) {
    console.log(`🧹 ${r.sku ?? "—"} ${r.name.slice(0, 40)} — ${Object.keys(r.imageIssues).join(", ")}`);
    delete r.imageIssues;
    cleared++;
  }
}

const { error: upErr } = await sb
  .from("catalog_review_batches")
  .update({ state } as never)
  .eq("id", BATCH_ID);
if (upErr) { console.error("update failed", upErr.message); process.exit(1); }
console.log(`\n💾 Изчистих флаговете на ${cleared} продукта.`);
