/** Final authoritative apply: set every row's imageSlots.scene from urls.json in
 *  ONE clean write (read-merge, only touches the scene slot), so the batch is
 *  consistent regardless of what the concurrent runs did. Backs up first. */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const urls = JSON.parse(fs.readFileSync(".out/scene-all/urls.json", "utf8")) as Record<string, string>;
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const { data, error } = await sb.from("catalog_review_batches").select("state, updated_at").eq("id", BATCH_ID).single();
if (error || !data) { console.error("load failed", error?.message); process.exit(1); }
// deno-lint-ignore no-explicit-any
const state = (data as any).state;
fs.writeFileSync(`.out/batch-backup-scenes-${Date.now()}.json`, JSON.stringify(state));
let set = 0, missing = 0;
// deno-lint-ignore no-explicit-any
for (const r of state.rows as any[]) {
  if (!r.sku) continue;
  if (urls[r.sku]) { r.imageSlots = { ...(r.imageSlots ?? {}), scene: urls[r.sku] }; if (r.imageIssues?.scene) delete r.imageIssues.scene; set++; }
  else if (r.imageSlots?.clean) missing++;
}
const { error: upErr } = await sb.from("catalog_review_batches").update({ state } as never).eq("id", BATCH_ID);
if (upErr) { console.error("write failed", upErr.message); process.exit(1); }
console.log(`✅ scene set on ${set} rows · ${missing} without a scene url · batch updated`);
