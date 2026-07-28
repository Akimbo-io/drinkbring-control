/**
 * Scope check: how many of the 190 batch rows ALREADY EXIST in the shop, matched
 * by their Код against CloudCart's REAL variant SKUs (not the unreliable local
 * mirror). Read-only. Prints the already-exists list so Frina doesn't re-create
 * duplicates on approval.
 */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const { getVariantIndexBySku } = await import("../src/lib/cloudcart");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;

const { data } = await sb.from("catalog_review_batches").select("state").eq("id", "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c").single();
// deno-lint-ignore no-explicit-any
const rows: any[] = (data as any).state.rows.filter((r: any) => r.sku);

console.log("fetching CloudCart variant index (real Кодове)...");
const { bySku, dupeSkus } = await getVariantIndexBySku();
const nums = [...bySku.keys()].map((s) => Number(s)).filter((n) => Number.isFinite(n));
const recent = nums.filter((n) => n >= 23000).length;
console.log(`shop has ${bySku.size} variant codes (${dupeSkus.size} reused) · numeric range ${Math.min(...nums)}–${Math.max(...nums)} · ${recent} codes ≥23000`);

const exists: Array<{ sku: string; name: string; productId: number | null; flaggedDup: boolean }> = [];
for (const r of rows) {
  const code = String(r.sku).trim();
  const v = bySku.get(code);
  if (v) exists.push({ sku: code, name: r.name, productId: v.productId, flaggedDup: !!r.duplicate });
}

console.log(`\n=== ${exists.length}/${rows.length} batch rows ALREADY EXIST in the shop (by Код) ===`);
console.log(`   of those, ${exists.filter((e) => e.flaggedDup).length} were flagged as duplicate by the name-dedup, ${exists.filter((e) => !e.flaggedDup).length} SLIPPED THROUGH as "new".\n`);
for (const e of exists) console.log(`${e.flaggedDup ? "  (flagged)" : "❌ MISSED "} ${e.sku}  prod ${e.productId ?? "?"}  ${e.name}`);
fs.writeFileSync(".out/dupe-scan.json", JSON.stringify(exists, null, 2));
console.log(`\nwrote .out/dupe-scan.json`);
