/**
 * Dump the current flag inventory from the review batch: every row that still
 * has an imageIssues entry, with the slot(s) flagged, the flag text, and the
 * current slot URLs. Read-only. Writes .out/flag-inventory.json for the montage.
 *
 *   npx tsx scripts/_flag-inventory.mts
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
if (!sb) { console.error("no service role"); process.exit(1); }

const { data: batch, error } = await sb
  .from("catalog_review_batches").select("state, updated_at").eq("id", BATCH_ID).single();
if (error || !batch) { console.error("load failed", error?.message); process.exit(1); }

// deno-lint-ignore no-explicit-any
const row = batch as { state: any; updated_at: string };
const ageMin = (Date.now() - new Date(row.updated_at).getTime()) / 60000;
console.log(`batch last written ${ageMin.toFixed(1)} min ago (${row.updated_at})\n`);

// deno-lint-ignore no-explicit-any
const rows: any[] = row.state.rows ?? [];
const out: any[] = [];
for (const r of rows) {
  const issues = r.imageIssues ?? {};
  const slots = Object.keys(issues).filter((k) => issues[k]);
  if (!slots.length) continue;
  out.push({ sku: r.sku, name: r.name ?? r.title ?? "", slots, issues, imageSlots: r.imageSlots ?? {} });
}
out.sort((a, b) => String(a.sku).localeCompare(String(b.sku)));

for (const o of out) {
  console.log(`${o.sku}  ${String(o.name).slice(0, 40)}`);
  for (const s of o.slots) console.log(`     [${s}] ${o.issues[s]}`);
}
const bySlot: Record<string, number> = {};
for (const o of out) for (const s of o.slots) bySlot[s] = (bySlot[s] ?? 0) + 1;
console.log(`\nTOTAL flagged rows: ${out.length}`);
console.log(`by slot:`, bySlot);

fs.writeFileSync(".out/flag-inventory.json", JSON.stringify(out, null, 2));
console.log(`\nwrote .out/flag-inventory.json`);
