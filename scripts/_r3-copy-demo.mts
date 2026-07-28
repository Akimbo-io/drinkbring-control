/** Demo the copy polish on the first 3 liqueurs: proofread Bulgarian + CTA +
 *  source note. Prints BEFORE/AFTER. Does NOT touch the batch. */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const { polishProductCopy } = await import("../src/lib/copy-polish");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const { data } = await sb.from("catalog_review_batches").select("state").eq("id", "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c").single();
// deno-lint-ignore no-explicit-any
const rows: any[] = (data as any).state.rows;
const liq = rows.filter((r) => (r.category ?? "").toLowerCase().includes("ликьор")).slice(0, 3);

for (const r of liq) {
  console.log("\n\n██████████ SKU", r.sku, "·", r.name, "██████████");
  console.log("\n----- ПРЕДИ -----\n" + r.description);
  const polished = await polishProductCopy({ sku: r.sku, name: r.name, subheading: r.subheading, brand: r.brand ?? r.linkedBrand ?? null, description: r.description });
  console.log("\n----- СЛЕД -----\n" + polished);
}
