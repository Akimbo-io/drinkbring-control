/**
 * End-to-end proof of the reconcile pipeline against a real Microinvest export.
 * Parses the sheet, pulls every live CloudCart variant, runs the diff, prints
 * the report. Read-only — writes nothing to the shop.
 *
 *   npx tsx scripts/_reconcile-probe.mts "C:/Users/babas/Downloads/Стоки DrinkBring.xlsx"
 */
import fs from "node:fs";
import path from "node:path";

for (const line of fs.readFileSync(path.join(process.cwd(), ".env"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
}

const file = process.argv[2] ?? "C:/Users/babas/Downloads/Стоки DrinkBring.xlsx";

const { parseSheetBuffer } = await import("../src/lib/sheet-parser");
const { getVariantIndexBySku } = await import("../src/lib/cloudcart");
const { reconcile } = await import("../src/lib/reconcile");

const parsed = parseSheetBuffer(fs.readFileSync(file));
console.log(`Parsed ${parsed.rows.length} rows · mapping:`, parsed.mapping);
console.log(`  with quantity: ${parsed.rows.filter((r) => r.quantity != null).length}`);

console.log(`\nPulling live variants from CloudCart…`);
const t0 = Date.now();
const { bySku, dupeSkus } = await getVariantIndexBySku();
console.log(`  ${bySku.size} variants · ${dupeSkus.size} duplicate codes · ${Date.now() - t0}ms`);

const report = reconcile(
  parsed.rows.map((r) => ({
    kod: r.sku,
    name: r.name,
    category: r.category,
    price: r.price,
    quantity: r.quantity,
  })),
  bySku,
  dupeSkus,
);

const s = report.summary;
console.log(`\n=== SUMMARY ===`);
console.log(`  total ${s.total} · matched ${s.matched} · missing ${s.missing}`);
console.log(`  price drift ${s.priceDrift} · out-of-stock(online) ${s.outOfStock} · in sync ${s.inSync}`);

console.log(`\n=== OUT OF STOCK ONLINE (has showroom stock) ===`);
for (const r of report.rows.filter((r) => r.issues.includes("oos")).slice(0, 12)) {
  console.log(`  [${r.kod}] ${r.name.slice(0, 42).padEnd(42)} showroom=${r.sheetQty} online=${r.liveQty}`);
}

console.log(`\n=== BIGGEST PRICE GAPS ===`);
for (const r of report.rows.filter((r) => r.issues.includes("price")).slice(0, 15)) {
  const d = r.priceDelta ?? 0;
  console.log(
    `  [${r.kod}] ${r.name.slice(0, 38).padEnd(38)} sheet=${String(r.sheetPrice).padStart(7)}  online=${String(r.livePrice).padStart(7)}  Δ${d > 0 ? "+" : ""}${d}`,
  );
}
console.log(`\n(rows with any issue: ${report.rows.length})`);
