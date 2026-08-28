import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const { data } = await sb.from("catalog_review_batches").select("state, updated_at").eq("id", "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c").single();
// deno-lint-ignore no-explicit-any
const rows: any[] = (data as any).state.rows;
const fix = JSON.parse(fs.readFileSync(".out/fix43-urls.json", "utf8")) as Record<string, string>;
let ok = 0;
for (const r of rows) if (r.sku && fix[r.sku] && r.imageSlots?.clean === fix[r.sku]) ok++;
console.log("updated", ((Date.now() - new Date((data as any).updated_at).getTime()) / 60000).toFixed(1), "min ago");
console.log("rows now pointing at the new fixed image:", ok, "/", Object.keys(fix).length);
