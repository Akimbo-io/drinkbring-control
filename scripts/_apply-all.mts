/**
 * ONE atomic write that finishes the batch: repoint all 38 studio slots to their
 * fixed images (.out/studio-urls.json) + all 16 brand slots to the real logos
 * (.out/brand-real, re-uploaded here to be safe), and clear the matching flags.
 *
 * SAFETY: refuses to write if the batch was touched in the last MIN_QUIET_MIN
 * minutes (review tab open + auto-saving → our write would be reverted). Keeps a
 * timestamped backup of the pre-write state so the flags/pointers are restorable.
 *
 *   npx tsx scripts/_apply-all.mts          # dry-run: report only
 *   npx tsx scripts/_apply-all.mts --write  # do the atomic write
 */
import fs from "node:fs";
import path from "node:path";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const WRITE = process.argv.includes("--write");
const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const MIN_QUIET_MIN = 3;

const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient();
if (!sb) { console.error("no service role key"); process.exit(1); }

// --- upload the 16 brand logos (idempotent, safe) → brandUrls map ---
const brandDir = path.join(process.cwd(), ".out", "brand-real");
const brandUrls: Record<string, string> = {};
for (const f of fs.readdirSync(brandDir).filter((x) => x.endsWith(".png"))) {
  const sku = f.replace(".png", "");
  const key = `catalog/${sku}-brand.png`;
  await sb.storage.from("media").upload(key, fs.readFileSync(path.join(brandDir, f)), { contentType: "image/png", upsert: true });
  brandUrls[sku] = `${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`;
}

const studioUrls: Record<string, string> = JSON.parse(fs.readFileSync(".out/studio-urls.json", "utf8"));

const { data: batch, error } = await sb
  .from("catalog_review_batches").select("state, updated_at").eq("id", BATCH_ID).single();
if (error || !batch) { console.error("load failed", error?.message); process.exit(1); }
// deno-lint-ignore no-explicit-any
const row = batch as { state: any; updated_at: string };
const ageMin = (Date.now() - new Date(row.updated_at).getTime()) / 60000;
console.log(`batch last written ${ageMin.toFixed(1)} min ago  ·  brands ${Object.keys(brandUrls).length}  ·  studio ${Object.keys(studioUrls).length}`);

if (WRITE && ageMin < MIN_QUIET_MIN) {
  console.error(`\n⛔ Too recent — the review tab is open and saving. Close /catalog/queue, wait ${MIN_QUIET_MIN}min, re-run. Aborting so we don't get clobbered.`);
  process.exit(2);
}

// backup the pre-write state so this is reversible
fs.writeFileSync(`.out/batch-backup-${Date.now()}.json`, JSON.stringify(row.state));

let cleanN = 0, brandN = 0, clearedClean = 0, clearedBrand = 0;
// deno-lint-ignore no-explicit-any
for (const r of row.state.rows as any[]) {
  if (!r.sku) continue;
  if (studioUrls[r.sku]) {
    r.imageSlots = { ...(r.imageSlots ?? {}), clean: studioUrls[r.sku] };
    cleanN++;
    if (r.imageIssues && "clean" in r.imageIssues) { delete r.imageIssues.clean; clearedClean++; }
  }
  if (brandUrls[r.sku]) {
    r.imageSlots = { ...(r.imageSlots ?? {}), brand: brandUrls[r.sku] };
    brandN++;
    if (r.imageIssues && "brand" in r.imageIssues) { delete r.imageIssues.brand; clearedBrand++; }
  }
}
console.log(`repoint: clean ${cleanN}, brand ${brandN}  ·  cleared flags: clean ${clearedClean}, brand ${clearedBrand}`);

if (!WRITE) { console.log(`\n(dry-run — pass --write when the tab is quiet)`); process.exit(0); }

const { error: upErr } = await sb
  .from("catalog_review_batches").update({ state: row.state } as never).eq("id", BATCH_ID);
if (upErr) { console.error("write failed", upErr.message); process.exit(1); }
console.log(`\n💾 Готово. ${cleanN} студийни + ${brandN} марки обновени, ${clearedClean + clearedBrand} флага изчистени. Кажи на Фрина да презареди /catalog/queue.`);
