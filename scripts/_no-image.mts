/**
 * Precisely report products with no usable clean slide: no URL at all vs URL
 * present but dead (404/unfetchable). Read-only.
 *   npx tsx scripts/_no-image.mts
 */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const { data: batch } = await sb.from("catalog_review_batches").select("state").eq("id", BATCH_ID).single();
// deno-lint-ignore no-explicit-any
const rows: any[] = (batch as any).state.rows ?? [];

const noUrl: string[] = [];
const deadUrl: string[] = [];
for (const r of rows) {
  const slots = r.imageSlots ?? {};
  const clean: string | undefined = slots.clean;
  if (!clean) {
    const other = ["scene", "brand"].filter((k) => slots[k]);
    noUrl.push(`${r.sku}  ${(r.name ?? "").slice(0, 40)}  [има: ${other.join(",") || "нищо"}]`);
    continue;
  }
  try {
    const rr = await fetch(clean, { headers: { "user-agent": "Mozilla/5.0" } });
    if (!rr.ok) { deadUrl.push(`${r.sku}  ${(r.name ?? "").slice(0, 40)}  (${rr.status})`); continue; }
    const buf = Buffer.from(await rr.arrayBuffer());
    if (buf.length < 2048) deadUrl.push(`${r.sku}  ${(r.name ?? "").slice(0, 40)}  (${buf.length}B stub)`);
  } catch { deadUrl.push(`${r.sku}  ${(r.name ?? "").slice(0, 40)}  (fetch err)`); }
}
console.log(`\n=== NO clean image at all (${noUrl.length}) ===`);
noUrl.forEach((s) => console.log("  " + s));
console.log(`\n=== clean URL present but DEAD (${deadUrl.length}) ===`);
deadUrl.forEach((s) => console.log("  " + s));
console.log(`\ntotal rows ${rows.length} · with a working clean image ${rows.length - noUrl.length - deadUrl.length}`);
