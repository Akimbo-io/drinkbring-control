/** Dump the batch rows for scene generation: sku, name, category, has-clean-ref.
 *  Writes .out/scene-all/products.json and prints a category breakdown. */
import fs from "node:fs";
import path from "node:path";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const OUT = path.join(process.cwd(), ".out", "scene-all");
fs.mkdirSync(OUT, { recursive: true });
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const { data } = await sb.from("catalog_review_batches").select("state").eq("id", "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c").single();
// deno-lint-ignore no-explicit-any
const rows: any[] = (data as any).state.rows;
const out = rows.map((r) => ({
  sku: r.sku ?? null,
  name: r.name ?? "",
  category: r.category ?? r.categoryName ?? null,
  clean: r.imageSlots?.clean ?? null,
  scene: r.imageSlots?.scene ?? null,
})).filter((r) => r.sku);
fs.writeFileSync(path.join(OUT, "products.json"), JSON.stringify(out, null, 2));
const withClean = out.filter((r) => r.clean).length;
const withScene = out.filter((r) => r.scene).length;
const cats = new Map<string, number>();
for (const r of out) cats.set(r.category ?? "—", (cats.get(r.category ?? "—") ?? 0) + 1);
console.log(`rows:${out.length}  with clean-ref:${withClean}  already have scene:${withScene}`);
console.log("categories:");
for (const [c, n] of [...cats.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${n.toString().padStart(3)}  ${c}`);
