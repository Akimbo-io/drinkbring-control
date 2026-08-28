/**
 * Point the batch's imageSlots at the already-regenerated storage files (fresh
 * cache-bust). Used after previewing regenerated slides so we commit exactly the
 * versions we inspected — without regenerating (which would re-roll the AI scene).
 *
 *   npx tsx scripts/_patch-slot-urls.mts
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

// (sku, slide) → storage object key. These files were already regenerated and
// eyeballed; we just re-point the batch at them with a new ?v=.
const PATCH: Array<{ sku: string; slide: "clean" | "scene" }> = [
  { sku: "22041", slide: "clean" },
  { sku: "24560", slide: "clean" },
  { sku: "23986", slide: "clean" },
  { sku: "22729", slide: "clean" },
  { sku: "4", slide: "scene" },
];

const { data: batch, error } = await sb
  .from("catalog_review_batches").select("state").eq("id", BATCH_ID).single();
if (error || !batch) { console.error("load batch failed", error?.message); process.exit(1); }
// deno-lint-ignore no-explicit-any
const state = (batch as { state: any }).state;
const rows: Array<{ sku: string | null; name: string; imageSlots?: Record<string, string> }> = state.rows;

let changed = 0;
for (const p of PATCH) {
  const row = rows.find((r) => r.sku === p.sku);
  if (!row) { console.log(`⚠️ ${p.sku} липсва`); continue; }
  const key = `catalog/${p.sku}-${p.slide}.png`;
  const base = sb.storage.from("media").getPublicUrl(key).data.publicUrl;
  const url = `${base}?v=${Date.now()}`;
  row.imageSlots = { ...(row.imageSlots ?? {}), [p.slide]: url };
  changed++;
  console.log(`✅ ${p.sku} ${p.slide} → ${key}`);
}

const { error: upErr } = await sb
  .from("catalog_review_batches")
  .update({ state } as never)
  .eq("id", BATCH_ID);
if (upErr) { console.error("patch failed", upErr.message); process.exit(1); }
console.log(`\n💾 Обнових ${changed} слайда в партидата.`);
