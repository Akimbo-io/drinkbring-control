#!/usr/bin/env node
/**
 * Import Frina's priority list into competitor_priority_products (db/053).
 * Input: her xlsx ("За сравняване на топ продукти DrinkBring.com" — one product
 * name per row, "0.7/40"-style volume/ABV notation) or any single-column sheet.
 *
 *   node scripts/import-priority-products.mjs "C:\path\to\sravnqwane na ceni.xlsx"
 *   node scripts/import-priority-products.mjs --dry "C:\path\to\file.xlsx"
 *
 * Resolves each line against the products mirror with the SAME matcher the
 * competitor pipeline uses (volume-aware, alias-aware), prefers in-stock
 * products on ties, REPLACES the whole table (her list is the truth), and
 * prints every resolution for eyeballing. Unresolved lines are reported, never
 * silently dropped.
 */
import { readFileSync } from "node:fs";
import xlsx from "xlsx";
import { buildIndex, findMatches } from "../src/lib/scrape/matcher.mjs";

const args = process.argv.slice(2).filter((a) => a !== "--dry");
const DRY = process.argv.includes("--dry");
const FILE = args[0];
if (!FILE) {
  console.error("usage: node scripts/import-priority-products.mjs [--dry] <xlsx>");
  process.exit(1);
}

const env = Object.fromEntries(
  readFileSync(new URL("../.env", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
);
const SB = env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };

// ── 1. read the sheet: first non-empty cell per row, skip the title row ──
const wb = xlsx.readFile(FILE);
const sheet = wb.Sheets[wb.SheetNames[0]];
const rows = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: "" });
const names = [];
for (const r of rows) {
  const cell = String(r.find((c) => String(c).trim()) ?? "").trim();
  if (!cell || /за сравняване|топ продукти/i.test(cell)) continue;
  names.push(cell);
}
console.log(`sheet lines: ${names.length}`);

// ── 2. load the products mirror (id, name, stock) ──
const products = [];
for (let from = 0; ; from += 1000) {
  const page = await fetch(
    `${SB}/rest/v1/products?select=id,name,stock_qty,availability&order=id.asc`,
    { headers: { ...H, Range: `${from}-${from + 999}` } },
  ).then((r) => r.json());
  products.push(...page);
  if (page.length < 1000) break;
}
const index = buildIndex(products);
const byId = new Map(products.map((p) => [p.id, p]));

// Hand-audited resolutions the fuzzy matcher can't make safely (checked
// against the live catalog 2026-08-03). Keyed on the normalized sheet line.
const OVERRIDES = new Map([
  // Plain classic Gordon's — catalog names it by its green bottle, and the
  // color guard keeps the fuzzy matcher away from it.
  ["gordon's gin", 1568], // Gordon's Джин UK зелена бутилка
  ["beluga 1/40", 730],   // Beluga 1 л (the plain bottle, not the 2x bundle)
  // "beluga 0.7/40" stays unresolved on purpose: the catalog has NO plain
  // 700ml Beluga (only 1L/1.5L/minis and flavored variants).
]);

// ── 3. resolve each line (volume-aware via the "0.7/40" notation) ──
const resolved = [];
const misses = [];
for (const [i, line] of names.entries()) {
  const override = OVERRIDES.get(line.toLowerCase().replace(/\s+/g, " ").trim());
  if (override != null && byId.has(override)) {
    const p = byId.get(override);
    resolved.push({
      product_id: override,
      rank: i + 1,
      source_name: line,
      _resolved: p.name,
      _confidence: 1,
      _instock: p.availability !== "OutOfStock" && (p.stock_qty == null || p.stock_qty > 0),
      _override: true,
    });
    continue;
  }
  // The matcher's own parseVolumeMl reads the slash notation from the line;
  // findMatches also tolerates a null volume. Threshold slightly relaxed:
  // these are hand-typed lines ("Джони Уокър блек"), not shop listings.
  const matches = findMatches(line, null, products, index, {
    threshold: 0.5,
    // Hand-typed 1-2 word lines: one distinctive token (the brand) is enough.
    minTokens: 1,
    minDistinctive: 1,
  });
  if (matches.length === 0) {
    misses.push(line);
    continue;
  }
  // Prefer the best-scoring IN-STOCK product; fall back to the best overall.
  const inStock = matches.find((m) => {
    const p = byId.get(m.productId);
    return p && p.availability !== "OutOfStock" && (p.stock_qty == null || p.stock_qty > 0);
  });
  const pick = inStock ?? matches[0];
  resolved.push({
    product_id: pick.productId,
    rank: i + 1,
    source_name: line,
    _resolved: byId.get(pick.productId)?.name,
    _confidence: pick.confidence,
    _instock: !!inStock,
  });
}

console.log(`\nresolved ${resolved.length}/${names.length}:`);
for (const r of resolved) {
  console.log(
    `  ${String(r.rank).padStart(2)}. ${r.source_name}\n      → [${r.product_id}] ${r._resolved} (${r._override ? "ръчно" : `${Math.round(r._confidence * 100)}%`}${r._instock ? "" : " ⚠️ изчерпан"})`,
  );
}
if (misses.length) {
  console.log(`\n⚠️ unresolved (${misses.length}):`);
  for (const m of misses) console.log(`  · ${m}`);
}

if (DRY) {
  console.log("\n--dry: nothing written");
  process.exit(0);
}

// ── 4. replace the table (her list is the truth; dedupe keeps first rank) ──
const seen = new Set();
const payload = resolved
  .filter((r) => (seen.has(r.product_id) ? false : seen.add(r.product_id)))
  .map(({ product_id, rank, source_name }) => ({ product_id, rank, source_name }));

const del = await fetch(`${SB}/rest/v1/competitor_priority_products?product_id=gte.0`, {
  method: "DELETE",
  headers: H,
});
if (!del.ok) throw new Error(`delete: ${del.status} ${await del.text()}`);
const ins = await fetch(`${SB}/rest/v1/competitor_priority_products`, {
  method: "POST",
  headers: { ...H, Prefer: "return=minimal" },
  body: JSON.stringify(payload),
});
if (!ins.ok) throw new Error(`insert: ${ins.status} ${await ins.text()}`);
console.log(`\n✅ competitor_priority_products replaced: ${payload.length} rows`);
