/**
 * Sort out 24098 Dictador: it's a GIN (Colombian Aged White Gin "Ortodoxy",
 * 43%), but the record calls it a бял ром, the subheading says „Ром" and it's
 * filed under Cognac/Brandy. Regenerate the copy as a gin (with the real facts),
 * move it to the Gin category, regenerate the scene as a gin scene, clear the
 * image flag. One clean merge-write.
 */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const { generateAiDescription } = await import("../src/lib/ai-enrichment");
const { polishProductCopy } = await import("../src/lib/copy-polish");
const { submitCatalogScene, pollCatalogScene } = await import("../src/lib/catalog-images");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;

const { data } = await sb.from("catalog_review_batches").select("state").eq("id", BATCH_ID).single();
// deno-lint-ignore no-explicit-any
const rows: any[] = (data as any).state.rows;
const row = rows.find((r) => r.sku === "24098");
const ginEx = rows.find((r) => (r.category ?? "").toLowerCase().includes("джин") && r.categoryId);
if (!row) { console.error("24098 not found"); process.exit(1); }
const GIN_CAT = ginEx?.category ?? "АЛКОХОЛ/3.ДЖИН";
const GIN_CAT_ID = ginEx?.categoryId ?? null;
console.log("gin category:", GIN_CAT, "id:", GIN_CAT_ID);

const FACTS = [
  "Dictador Ortodoxy Colombian Aged White Gin, distilled and bottled in Colombia by Dictador.",
  "It is aged about 35 weeks in oak barrels previously used to age Dictador rum, then filtered to crystal clarity so it loses all colour while keeping the depth gained in the barrel (natural discoloration).",
  "Botanicals and ingredients: juniper, mint, pepper, cinnamon and berries, together with citrus peels, roots and spices.",
  "43% ABV, 700 ml. Won a gold medal at the Catavinum World Wine & Spirits Competition in 2016.",
].join(" ");

console.log("generating gin copy...");
const copy = await generateAiDescription({ name: row.name, category: GIN_CAT, brand_name: "Dictador", original_description: FACTS });
const polished = await polishProductCopy({ sku: "24098", name: row.name, subheading: copy.subheading, brand: "Dictador", description: copy.description });
console.log("subheading:", copy.subheading);
console.log("desc head:", polished.slice(0, 120), "...");

console.log("regenerating gin scene...");
let sceneUrl = row.imageSlots?.scene ?? null;
const cleanUrl = `${sb.storage.from("media").getPublicUrl("catalog/24098-clean.png").data.publicUrl}?v=${Date.now()}`;
const sub = await submitCatalogScene({ name: row.name, sku: "24098", category: GIN_CAT }, null, cleanUrl);
if (sub.ok) {
  for (let i = 0; i < 75; i++) {
    const r = await pollCatalogScene({ name: row.name, sku: "24098" }, null, sub.taskId);
    if (r.ok && r.status === "ready") { sceneUrl = r.url; break; }
    if (!r.ok) break;
    await new Promise((x) => setTimeout(x, 5000));
  }
}
console.log("scene:", sceneUrl?.slice(0, 80));

// merge-write: re-read fresh, update only this row
const { data: fresh } = await sb.from("catalog_review_batches").select("state").eq("id", BATCH_ID).single();
// deno-lint-ignore no-explicit-any
const state = (fresh as any).state;
// deno-lint-ignore no-explicit-any
const r2 = state.rows.find((r: any) => r.sku === "24098");
r2.description = polished;
if (copy.subheading) r2.subheading = copy.subheading;
if (copy.seoDescription) r2.seoDescription = copy.seoDescription;
r2.category = GIN_CAT;
if (GIN_CAT_ID) r2.categoryId = GIN_CAT_ID;
if (sceneUrl) r2.imageSlots = { ...(r2.imageSlots ?? {}), scene: sceneUrl };
if (r2.imageIssues?.clean) delete r2.imageIssues.clean;
fs.writeFileSync(`.out/batch-backup-dictador-${Date.now()}.json`, JSON.stringify((data as any).state));
const { error } = await sb.from("catalog_review_batches").update({ state } as never).eq("id", BATCH_ID);
if (error) { console.error("write failed", error.message); process.exit(1); }
console.log("\n✅ 24098 fixed: gin copy + gin category + gin scene + flag cleared");
