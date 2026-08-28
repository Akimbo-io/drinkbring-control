/**
 * Apply ALL batch fixes in ONE write (the regenerated files already live in
 * storage). Points brand + studio + scene slots at the good files and clears the
 * resolved flags. Safe to re-run (idempotent).
 *
 *   npx tsx scripts/_reapply-fixes.mts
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

// Regenerated per-product brand cards (catalog/<sku>-brand.png).
const BRAND_SKUS = ["22692", "23726", "22041", "23448", "24077", "24093", "24002",
  "23747", "1174", "24122", "23685", "24080", "23746", "22725"];
// Regenerated studio slides (catalog/<sku>-clean.png).
const CLEAN_SKUS = ["23986", "22041", "24560", "22729", "24549", "24550", "24091",
  "24056", "23536", "21873", "24076", "21878", "23126", "22722", "1097", "23798",
  "23799", "24077", "23469", "1115", "24095", "24093", "22923", "24002", "23723",
  "21999", "23938"];
// Regenerated scene slide.
const SCENE_SKUS = ["4"];

const pub = (key: string) => `${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`;

const { data: batch, error } = await sb
  .from("catalog_review_batches").select("state").eq("id", BATCH_ID).single();
if (error || !batch) { console.error("load failed", error?.message); process.exit(1); }
// deno-lint-ignore no-explicit-any
const state = (batch as { state: any }).state;
const rows: Array<{ sku: string | null; imageSlots?: Record<string, string>; imageIssues?: unknown }> = state.rows;

let brand = 0, clean = 0, scene = 0, cleared = 0;
for (const r of rows) {
  const sku = r.sku ?? "";
  if (BRAND_SKUS.includes(sku)) { r.imageSlots = { ...(r.imageSlots ?? {}), brand: pub(`catalog/${sku}-brand.png`) }; brand++; }
  if (CLEAN_SKUS.includes(sku)) { r.imageSlots = { ...(r.imageSlots ?? {}), clean: pub(`catalog/${sku}-clean.png`) }; clean++; }
  if (SCENE_SKUS.includes(sku)) { r.imageSlots = { ...(r.imageSlots ?? {}), scene: pub(`catalog/${sku}-scene.png`) }; scene++; }
  if (r.imageIssues) { delete r.imageIssues; cleared++; }
}

const { error: upErr } = await sb
  .from("catalog_review_batches").update({ state } as never).eq("id", BATCH_ID);
if (upErr) { console.error("update failed", upErr.message); process.exit(1); }
console.log(`💾 brand:${brand}  clean:${clean}  scene:${scene}  flags cleared:${cleared}`);
