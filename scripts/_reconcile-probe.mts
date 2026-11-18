/**
 * End-to-end proof of the reconcile pipeline against a real Microinvest export.
 * Parses the sheet, pulls every live CloudCart variant, runs the diff, prints
 * the report. Read-only — writes nothing to the shop (GETs only).
 *
 *   npx tsx scripts/_reconcile-probe.mts "C:/Users/babas/Downloads/Стоки DrinkBring.xlsx"
 */
import fs from "node:fs";
import path from "node:path";

const envFile = [".env.local", ".env"].map((f) => path.join(process.cwd(), f)).find((f) => fs.existsSync(f));
for (const line of envFile ? fs.readFileSync(envFile, "utf8").split(/\r?\n/) : []) {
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
console.log(`  total ${s.total} · matched ${s.matched} · missing ${s.missing} · in sync ${s.inSync}`);
console.log(
  `  stock diffs ${s.stockDiff} (stockout ${s.stockout} · under ${s.under} · oversell ${s.oversell}, of which site-only ${s.siteOnly} · over ${s.over})`,
);
console.log(`  price drift ${s.priceDrift}`);

console.log(`\n=== TOP STOCK RISKS (warehouse → site) ===`);
for (const r of report.rows.filter((r) => r.issues.includes("stock")).slice(0, 15)) {
  console.log(`  [${r.kod}] ${(r.name || "(site-only)").slice(0, 40).padEnd(40)} ${String(r.stockRisk).padEnd(8)} wh=${r.sheetQty} site=${r.liveQty}`);
}

console.log(`\n=== BIGGEST PRICE GAPS ===`);
const priced = report.rows
  .filter((r) => r.issues.includes("price"))
  .sort((a, b) => Math.abs(b.priceDelta ?? 0) - Math.abs(a.priceDelta ?? 0));
for (const r of priced.slice(0, 10)) {
  const d = r.priceDelta ?? 0;
  console.log(
    `  [${r.kod}] ${r.name.slice(0, 38).padEnd(38)} sheet=${String(r.sheetPrice).padStart(7)}  online=${String(r.livePrice).padStart(7)}  Δ${d > 0 ? "+" : ""}${d}`,
  );
}
console.log(`\n(rows with any issue: ${report.rows.length})`);
