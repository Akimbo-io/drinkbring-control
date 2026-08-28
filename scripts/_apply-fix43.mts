/**
 * Repoint imageSlots.clean for the 41 re-fixed products (.out/fix43-urls.json) in
 * ONE atomic batch write. These weren't flagged, so no flags to clear — just the
 * image pointer swaps. Tab-quiet guard + pre-write backup.
 *
 *   npx tsx scripts/_apply-fix43.mts          # dry-run
 *   npx tsx scripts/_apply-fix43.mts --write  # do it
 */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const WRITE = process.argv.includes("--write");
const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const MIN_QUIET_MIN = 3;
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient();
if (!sb) { console.error("no service role"); process.exit(1); }

const urls = JSON.parse(fs.readFileSync(".out/fix43-urls.json", "utf8")) as Record<string, string>;
const { data: batch, error } = await sb.from("catalog_review_batches").select("state, updated_at").eq("id", BATCH_ID).single();
if (error || !batch) { console.error("load failed", error?.message); process.exit(1); }
// deno-lint-ignore no-explicit-any
const row = batch as { state: any; updated_at: string };
const ageMin = (Date.now() - new Date(row.updated_at).getTime()) / 60000;
console.log(`batch last written ${ageMin.toFixed(1)} min ago · repointing ${Object.keys(urls).length} clean slots`);
if (WRITE && ageMin < MIN_QUIET_MIN) {
  console.error(`\n⛔ Too recent — review tab is open + saving. Close /catalog/queue, wait ${MIN_QUIET_MIN}min, re-run.`);
  process.exit(2);
}
fs.writeFileSync(`.out/batch-backup-${Date.now()}.json`, JSON.stringify(row.state));

let n = 0;
// deno-lint-ignore no-explicit-any
for (const r of row.state.rows as any[]) {
  if (r.sku && urls[r.sku]) { r.imageSlots = { ...(r.imageSlots ?? {}), clean: urls[r.sku] }; n++; }
}
console.log(`matched + repointed: ${n}`);
if (!WRITE) { console.log(`\n(dry-run — pass --write when the tab is quiet)`); process.exit(0); }
const { error: upErr } = await sb.from("catalog_review_batches").update({ state: row.state } as never).eq("id", BATCH_ID);
if (upErr) { console.error("write failed", upErr.message); process.exit(1); }
console.log(`\n💾 Готово. ${n} студийни снимки обновени. Кажи на Фрина да презареди /catalog/queue.`);
