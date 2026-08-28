/**
 * Point the 14 flagged products at their freshly-regenerated REAL brand slides
 * (catalog/<sku>-brand.png, already overwritten in storage by _regen-brand-real)
 * and clear any leftover brand flag. ONE atomic batch write.
 *
 * SAFETY: refuses to write if the batch was touched in the last MIN_QUIET_MIN
 * minutes — that means the review tab is open and auto-saving, and our write
 * would be reverted within seconds (the queue clobber gotcha). Close the tab,
 * wait, then re-run.
 *
 *   npx tsx scripts/_apply-brand-real.mts          # dry-run: report freshness only
 *   npx tsx scripts/_apply-brand-real.mts --write  # do the atomic pointer write
 */
import fs from "node:fs";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}

const WRITE = process.argv.includes("--write");
const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const MIN_QUIET_MIN = 3;
const SKUS = ["23726", "22041", "23448", "22692", "24077", "24093", "24002", "23747", "1174", "24122", "23685", "24080", "23746", "22725"];

const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient();
if (!sb) { console.error("no service role key"); process.exit(1); }

const { data: batch, error } = await sb
  .from("catalog_review_batches").select("state, updated_at").eq("id", BATCH_ID).single();
if (error || !batch) { console.error("load failed", error?.message); process.exit(1); }

// deno-lint-ignore no-explicit-any
const row = batch as { state: any; updated_at: string };
const ageMin = (Date.now() - new Date(row.updated_at).getTime()) / 60000;
console.log(`batch last written ${ageMin.toFixed(1)} min ago (${row.updated_at})`);

if (WRITE && ageMin < MIN_QUIET_MIN) {
  console.error(`\n⛔ Too recent — the review tab is still open and saving. Close /catalog/queue, wait ${MIN_QUIET_MIN}min, re-run. Aborting so we don't get clobbered.`);
  process.exit(2);
}

const pub = (path: string) =>
  `${sb.storage.from("media").getPublicUrl(path).data.publicUrl}?v=${Date.now()}`;

let changed = 0;
const rows: Array<{ sku: string | null; imageSlots?: Record<string, string>; imageIssues?: Record<string, string> }> = row.state.rows;
for (const r of rows) {
  if (!r.sku || !SKUS.includes(r.sku)) continue;
  r.imageSlots = { ...(r.imageSlots ?? {}), brand: pub(`catalog/${r.sku}-brand.png`) };
  if (r.imageIssues && "brand" in r.imageIssues) delete r.imageIssues.brand;
  changed++;
  console.log(` · ${r.sku}  → catalog/${r.sku}-brand.png`);
}

if (!WRITE) { console.log(`\n(dry-run — ${changed} rows would update; pass --write when the tab is quiet)`); process.exit(0); }

const { error: upErr } = await sb
  .from("catalog_review_batches")
  .update({ state: row.state } as never)
  .eq("id", BATCH_ID);
if (upErr) { console.error("write failed", upErr.message); process.exit(1); }
console.log(`\n💾 Обнових ${changed} марки в партидата. Кажи на Фрина да презареди /catalog/queue.`);
