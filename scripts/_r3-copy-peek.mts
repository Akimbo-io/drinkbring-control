/** Dump the description/subheading/seo of the first few ЛИКЬОР rows so I can see
 *  the actual Bulgarian errors Frina flagged. Read-only. */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const { data } = await sb.from("catalog_review_batches").select("state").eq("id", "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c").single();
// deno-lint-ignore no-explicit-any
const rows: any[] = (data as any).state.rows;
const liq = rows.filter((r) => (r.category ?? "").toLowerCase().includes("ликьор")).slice(0, 3);
for (const r of liq) {
  console.log("\n========================================");
  console.log("SKU", r.sku, "·", r.name, "·", r.category);
  console.log("--- ПОДЗАГЛАВИЕ:", r.subheading ?? "(none)");
  console.log("--- SEO:", r.seoDescription ?? r.seo_description ?? "(none)");
  console.log("--- ОПИСАНИЕ:\n" + (r.description ?? "(none)"));
}
console.log("\n\nkeys on a row:", Object.keys(liq[0] ?? {}).join(", "));
