/**
 * Apply the round-2 fixes to the review batch in ONE atomic write:
 *   - repoint imageSlots.brand for the 13 corrected brand logos (.out/brand-r2/urls.json)
 *   - repoint imageSlots.clean for the 8 re-sourced bottles (.out/bottle-r2/urls.json)
 *   - repoint imageSlots.scene for SKU 4 if a new scene exists (.out/scene-r2/url.txt)
 *   - clear the resolved imageIssues flags, EXCEPT the ones in KEEP_FLAGGED
 * Tab-quiet guard (>3 min since last batch write) + pre-write backup.
 *
 *   npx tsx scripts/_r2-apply.mts           # dry-run
 *   npx tsx scripts/_r2-apply.mts --write   # do it
 */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const WRITE = process.argv.includes("--write");
const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const MIN_QUIET_MIN = 3;
// Slots to repoint but leave FLAGGED for the operator to verify.
const KEEP_FLAGGED: Record<string, string[]> = { "24098": ["clean"] }; // Dictador variant

const brand = JSON.parse(fs.readFileSync(".out/brand-r2/urls.json", "utf8")) as Record<string, string>;
const clean = JSON.parse(fs.readFileSync(".out/bottle-r2/urls.json", "utf8")) as Record<string, string>;
const sceneUrl = fs.existsSync(".out/scene-r2/url.txt") ? fs.readFileSync(".out/scene-r2/url.txt", "utf8").trim() : "";

const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient();
if (!sb) { console.error("no service role"); process.exit(1); }

const { data: batch, error } = await sb.from("catalog_review_batches").select("state, updated_at").eq("id", BATCH_ID).single();
if (error || !batch) { console.error("load failed", error?.message); process.exit(1); }
// deno-lint-ignore no-explicit-any
const row = batch as { state: any; updated_at: string };
const ageMin = (Date.now() - new Date(row.updated_at).getTime()) / 60000;
console.log(`batch last written ${ageMin.toFixed(1)} min ago`);
if (WRITE && ageMin < MIN_QUIET_MIN) {
  console.error(`\n⛔ Too recent — review tab likely open + saving. Close /catalog/queue, wait ${MIN_QUIET_MIN}min, re-run.`);
  process.exit(2);
}

let repB = 0, repC = 0, repS = 0, cleared = 0, kept = 0;
// deno-lint-ignore no-explicit-any
for (const r of row.state.rows as any[]) {
  const sku = r.sku as string | null;
  if (!sku) continue;
  const keep = KEEP_FLAGGED[sku] ?? [];
  const issues = (r.imageIssues ?? {}) as Record<string, string>;
  if (brand[sku]) {
    r.imageSlots = { ...(r.imageSlots ?? {}), brand: brand[sku] }; repB++;
    if (issues.brand && !keep.includes("brand")) { delete issues.brand; cleared++; } else if (issues.brand) kept++;
  }
  if (clean[sku]) {
    r.imageSlots = { ...(r.imageSlots ?? {}), clean: clean[sku] }; repC++;
    if (issues.clean && !keep.includes("clean")) { delete issues.clean; cleared++; } else if (issues.clean) kept++;
  }
  if (sku === "4" && sceneUrl) {
    r.imageSlots = { ...(r.imageSlots ?? {}), scene: sceneUrl }; repS++;
    if (issues.scene && !keep.includes("scene")) { delete issues.scene; cleared++; } else if (issues.scene) kept++;
  }
  r.imageIssues = issues;
}
console.log(`repoint → brand:${repB} clean:${repC} scene:${repS} · flags cleared:${cleared} kept:${kept}`);
if (!WRITE) { console.log(`\n(dry-run — pass --write when the queue tab is quiet)`); process.exit(0); }

fs.writeFileSync(`.out/batch-backup-r2-${Date.now()}.json`, JSON.stringify(row.state));
const { error: upErr } = await sb.from("catalog_review_batches").update({ state: row.state } as never).eq("id", BATCH_ID);
if (upErr) { console.error("write failed", upErr.message); process.exit(1); }
console.log(`\n💾 Готово. Кажи на Фрина да презареди /catalog/queue.`);
