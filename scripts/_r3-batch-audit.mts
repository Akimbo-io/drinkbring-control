/**
 * FULL audit of the "Нови продукти · 190" batch (2dc5e92d-...), answering:
 *   1. How many rows are GENUINELY NEW (Код not already in the shop) vs how many
 *      already exist in CloudCart (matched by the real variant Код, not the
 *      unreliable local mirror).
 *   2. Duplicates WITHIN the batch itself: the same Код twice, the same name
 *      under different Кодове, and fuzzy near-dupes (same product, diff spelling).
 * Read-only. Writes .out/batch-audit.{md,json}.
 */
import fs from "node:fs";
import path from "node:path";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
process.env.SUPABASE_URL ??= process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const { getVariantIndexBySku } = await import("../src/lib/cloudcart");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
// @ts-ignore .mjs allowJs
const { buildIndex, findMatches } = await import("../src/lib/scrape/matcher.mjs");

const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const sb = getSupabaseAdminClient()!;
const { data } = await sb.from("catalog_review_batches").select("state").eq("id", BATCH_ID).single();
// deno-lint-ignore no-explicit-any
const allRows: any[] = (data as any).state.rows;
console.log(`batch has ${allRows.length} rows total`);

// --- 1. shop cross-check by Код -------------------------------------------
console.log("fetching CloudCart variant index (real Кодове)...");
const { bySku } = await getVariantIndexBySku();

const withSku = allRows.filter((r) => r.sku && String(r.sku).trim());
const noSku = allRows.filter((r) => !r.sku || !String(r.sku).trim());
const inShop: any[] = [];
const brandNew: any[] = [];
for (const r of withSku) {
  const v = bySku.get(String(r.sku).trim());
  if (v) inShop.push({ ...r, _prod: v.productId });
  else brandNew.push(r);
}

// --- 2a. within-batch: same Код twice -------------------------------------
const bySkuInBatch = new Map<string, any[]>();
for (const r of withSku) {
  const k = String(r.sku).trim();
  (bySkuInBatch.get(k) ?? bySkuInBatch.set(k, []).get(k)!).push(r);
}
const dupCodes = [...bySkuInBatch.entries()].filter(([, rs]) => rs.length > 1);

// --- 2b. within-batch: same/near name, DIFFERENT Код ----------------------
// Sheet names encode volume/abv as a trailing "0.7/47.4" token; strip it plus
// any ml/л size so "same product" collapses regardless of size annotation.
const norm = (s: string) =>
  s.normalize("NFKC").toLowerCase()
    .replace(/\d+(?:[.,]\d+)?\s*\/\s*\d+(?:[.,]\d+)?/g, " ")            // 0.7/47.4
    .replace(/\d+(?:[.,]\d+)?\s*(мл|ml|cl|сл|л|l|гр|g)(?![\p{L}])/giu, " ") // 700ml / 50гр
    .replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim();

const byName = new Map<string, any[]>();
for (const r of withSku) {
  const k = norm(r.name);
  if (!k) continue;
  (byName.get(k) ?? byName.set(k, []).get(k)!).push(r);
}
const dupNames = [...byName.entries()]
  .filter(([, rs]) => new Set(rs.map((x) => String(x.sku).trim())).size > 1)
  .map(([k, rs]) => ({ key: k, rows: rs }));

// --- 2c. fuzzy near-dupes within the batch (same product, diff spelling) ---
const volMl = (name: string): number | null => {
  let m = name.match(/(\d(?:[.,]\d+)?)\s*\/\s*\d/); if (m) { const n = parseFloat(m[1].replace(",", ".")); if (n > 0 && n < 10) return Math.round(n * 1000); }
  m = name.match(/(\d+(?:[.,]\d+)?)\s*ml\b/i); if (m) return Math.round(parseFloat(m[1].replace(",", ".")));
  m = name.match(/(\d+(?:[.,]\d+)?)\s*(?:l|л)(?![\p{L}])/iu); if (m) { const n = parseFloat(m[1].replace(",", ".")); return n < 10 ? Math.round(n * 1000) : Math.round(n); }
  return null;
};
const idxRows = withSku.map((r, i) => ({ id: i, name: r.name, price: r.price ?? null, url: "" }));
const index = buildIndex(idxRows);
const parent = new Map<number, number>(idxRows.map((r) => [r.id, r.id]));
const find = (x: number): number => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x)!)!); x = parent.get(x)!; } return x; };
for (const r of idxRows) {
  const matches = findMatches(r.name, volMl(r.name), idxRows, index, { threshold: 0.8 }) as Array<{ productId: number; confidence: number }>;
  for (const m of matches) {
    if (m.productId === r.id) continue;
    const a = withSku[r.id], b = withSku[m.productId];
    if (String(a.sku).trim() === String(b.sku).trim()) continue; // same code handled above
    parent.set(find(r.id), find(m.productId));
  }
}
const fgroups = new Map<number, any[]>();
for (const r of idxRows) { const root = find(r.id); (fgroups.get(root) ?? fgroups.set(root, []).get(root)!).push(withSku[r.id]); }
const fuzzyGroups = [...fgroups.values()].filter((g) => g.length > 1 && new Set(g.map((x) => norm(x.name))).size > 1);

// --- report ----------------------------------------------------------------
console.log(`\n================= BATCH AUDIT =================`);
console.log(`Total rows:                 ${allRows.length}`);
console.log(`  with a Код:               ${withSku.length}`);
console.log(`  missing a Код:            ${noSku.length}`);
console.log(`Already in shop (by Код):   ${inShop.length}   <- NOT new`);
console.log(`Genuinely NEW Кодове:       ${brandNew.length}`);
console.log(`Distinct new Кодове:        ${new Set(brandNew.map((r) => String(r.sku).trim())).size}`);
console.log(`\nWithin-batch duplicate Кодове (same code >1 row): ${dupCodes.length}`);
for (const [code, rs] of dupCodes) console.log(`  ${code} ×${rs.length}: ${rs.map((r) => r.name).join("  |  ")}`);
console.log(`\nWithin-batch same name, DIFFERENT Код: ${dupNames.length}`);
for (const g of dupNames) console.log(`  · ${g.rows.map((r) => `${r.sku}:${r.name}`).join("   ||   ")}`);
console.log(`\nWithin-batch fuzzy near-dupes: ${fuzzyGroups.length} groups`);
for (const g of fuzzyGroups) console.log(`  · ${g.map((r) => `${r.sku}:${r.name}`).join("   ||   ")}`);
if (inShop.length) {
  console.log(`\nAlready-in-shop rows:`);
  for (const r of inShop) console.log(`  ${r.sku}  prod ${r._prod ?? "?"}  ${r.name}`);
}

// markdown
const L: string[] = [];
L.push(`# Одит на партидата „Нови продукти · 190"`);
L.push(``);
L.push(`| Показател | Брой |`);
L.push(`|---|---|`);
L.push(`| Общо редове | ${allRows.length} |`);
L.push(`| С Код | ${withSku.length} |`);
L.push(`| Без Код | ${noSku.length} |`);
L.push(`| **Вече в магазина (по Код)** | **${inShop.length}** |`);
L.push(`| **Наистина нови Кодове** | **${brandNew.length}** |`);
L.push(`| Различни нови Кодове | ${new Set(brandNew.map((r) => String(r.sku).trim())).size} |`);
if (inShop.length) {
  L.push(``); L.push(`## Вече съществуват в магазина (по Код) — не са нови`);
  L.push(`| Код | Име | Продукт |`); L.push(`|---|---|---|`);
  for (const r of inShop) L.push(`| ${r.sku} | ${r.name} | ${r._prod ?? "?"} |`);
}
if (dupCodes.length) {
  L.push(``); L.push(`## Един и същ Код повече от веднъж в партидата`);
  for (const [code, rs] of dupCodes) { L.push(`- **${code}** ×${rs.length}`); for (const r of rs) L.push(`  - ${r.name}`); }
}
if (dupNames.length) {
  L.push(``); L.push(`## Едно и също име, различен Код`);
  for (const g of dupNames) { L.push(`- ${g.rows.map((r) => `\`${r.sku}\` ${r.name}`).join(" · ")}`); }
}
if (fuzzyGroups.length) {
  L.push(``); L.push(`## Възможни близки дубликати (размито съвпадение — за преглед)`);
  for (const g of fuzzyGroups) L.push(`- ${g.map((r) => `\`${r.sku}\` ${r.name}`).join(" · ")}`);
}
fs.mkdirSync(".out", { recursive: true });
fs.writeFileSync(path.join(".out", "batch-audit.md"), L.join("\n"));
fs.writeFileSync(path.join(".out", "batch-audit.json"), JSON.stringify({ total: allRows.length, withSku: withSku.length, noSku: noSku.length, inShop, brandNew, dupCodes: dupCodes.map(([c, rs]) => ({ code: c, rows: rs })), dupNames, fuzzyGroups }, null, 2));
console.log(`\nreport → .out/batch-audit.md`);
