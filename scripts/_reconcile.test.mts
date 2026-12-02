/**
 * „За редакция“ diff-logic checks (pure, no network, no DB).
 *
 *   npx tsx --test scripts/_reconcile.test.mts
 *
 * Guards: every stock difference is classified by risk and sorted most
 * dangerous first; a site-only variant with stock counts as 0 in the warehouse;
 * price drift ignores sub-cent rounding; a code not on the shop is "missing";
 * a reused code is a duplicate; the filters and the CSV export are what the
 * screen promises.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classifyStock,
  filterRows,
  reconcile,
  rowsToCsv,
  cloudcartAdminProductUrl,
  dashboardProductHref,
  type ReconcileInput,
} from "../src/lib/reconcile";
import type { LiveVariant } from "../src/lib/cloudcart";

const v = (sku: string, priceCents: number | null, quantity: number | null, productId = 1): LiveVariant => ({
  sku,
  priceCents,
  quantity,
  productId,
});

const live = new Map<string, LiveVariant>([
  ["A", v("A", 3200, 1, 101)], // in sync
  ["B", v("B", 3170, 4, 102)], // price drift only (sheet 25.00), stock equal
  ["C", v("C", 4500, 0, 103)], // stockout: site 0, warehouse 2
  ["D", v("D", 1000, 0, 104)], // site 0, warehouse 0 → no stock issue
  ["E", v("E", 2000, 3, 105)], // sub-cent price gap, stock equal → in sync
  ["F", v("F", 5000, 1, 106)], // duplicate code, stock equal
  ["G", v("G", 1500, 2, 107)], // under: site 2, warehouse 10
  ["H", v("H", 1500, 9, 108)], // over: site 9, warehouse 4
  ["I", v("I", 1500, 5, 109)], // oversell: site 5, warehouse 0 (listed with 0)
  ["J", v("J", 1500, 7, 110)], // site-only: not in the sheet, has stock
  ["K", v("K", 1500, 0, 111)], // not in the sheet, no stock → ignored
  ["L", v("L", 1200, -3, 112)], // negative site stock = 0; warehouse 6 → stockout
  ["M", v("M", 9900, 0, 113)], // stockout AND price drift
]);
const dupes = new Set<string>(["F"]);

const input: ReconcileInput[] = [
  { kod: "A", name: "A", category: null, price: 32.0, quantity: 1 },
  { kod: "B", name: "B", category: null, price: 25.0, quantity: 4 },
  { kod: "C", name: "C", category: null, price: 45.0, quantity: 2 },
  { kod: "D", name: "D", category: null, price: 10.0, quantity: 0 },
  { kod: "E", name: "E", category: null, price: 20.004, quantity: 3 },
  { kod: "F", name: "F", category: null, price: 50.0, quantity: 1 },
  { kod: " G ", name: "G", category: "Уиски", price: 15.0, quantity: 10 },
  { kod: "H", name: "H", category: null, price: 15.0, quantity: 4 },
  { kod: "I", name: "I", category: null, price: 15.0, quantity: 0 },
  { kod: "L", name: "L", category: null, price: 12.0, quantity: 6 },
  { kod: "M", name: "M", category: null, price: 80.0, quantity: 1 },
  { kod: "Z", name: "Z", category: null, price: 9.0, quantity: 1 }, // not in shop
];

const rep = reconcile(input, live, dupes);
const byKod = new Map(rep.rows.map((r) => [r.kod, r]));

test("classifyStock: risk buckets, unknown/negative counts as 0", () => {
  assert.equal(classifyStock(3, 3), null);
  assert.equal(classifyStock(0, 0), null);
  assert.equal(classifyStock(null, -2), null);
  assert.equal(classifyStock(2, 0), "stockout");
  assert.equal(classifyStock(2, null), "stockout");
  assert.equal(classifyStock(10, 2), "under");
  assert.equal(classifyStock(0, 5), "oversell");
  assert.equal(classifyStock(-1, 5), "oversell");
  assert.equal(classifyStock(4, 9), "over");
});

test("in-sync rows (incl. sub-cent price gap and both-empty stock) are not listed", () => {
  for (const k of ["A", "D", "E", "K"]) assert.equal(byKod.has(k), false, `${k} should not appear`);
});

test("each row gets the right issues, risk and deltas", () => {
  assert.deepEqual(byKod.get("B")!.issues, ["price"]);
  assert.equal(byKod.get("B")!.priceDelta, 6.7);
  assert.equal(byKod.get("B")!.stockRisk, null);

  assert.equal(byKod.get("C")!.stockRisk, "stockout");
  assert.equal(byKod.get("C")!.qtyDelta, -2);
  assert.equal(byKod.get("C")!.productId, 103);

  const g = byKod.get("G")!; // code trimmed before the lookup
  assert.equal(g.stockRisk, "under");
  assert.equal(g.qtyDelta, -8);
  assert.equal(g.category, "Уиски");

  assert.equal(byKod.get("H")!.stockRisk, "over");
  assert.equal(byKod.get("H")!.qtyDelta, 5);
  assert.equal(byKod.get("I")!.stockRisk, "oversell");
  assert.equal(byKod.get("L")!.stockRisk, "stockout");
  assert.equal(byKod.get("L")!.qtyDelta, -6);

  assert.deepEqual(byKod.get("M")!.issues, ["stock", "price"]);
  assert.deepEqual(byKod.get("F")!.issues, ["dupe"]);

  assert.deepEqual(byKod.get("Z")!.issues, ["missing"]);
  assert.equal(byKod.get("Z")!.livePrice, null);
  assert.equal(byKod.get("Z")!.productId, null);
});

test("a live variant with stock that the sheet doesn't list = oversell, warehouse 0", () => {
  const j = byKod.get("J")!;
  assert.deepEqual(j.issues, ["stock", "siteOnly"]);
  assert.equal(j.stockRisk, "oversell");
  assert.equal(j.sheetQty, 0);
  assert.equal(j.liveQty, 7);
  assert.equal(j.qtyDelta, 7);
  assert.equal(j.productId, 110);
  assert.equal(j.name, ""); // the route fills the name from the mirror
});

test("summary tallies", () => {
  const s = rep.summary;
  assert.equal(s.total, 12);
  assert.equal(s.matched, 11);
  assert.equal(s.missing, 1);
  assert.equal(s.priceDrift, 2); // B, M
  assert.equal(s.stockout, 3); // C, L, M
  assert.equal(s.under, 1); // G
  assert.equal(s.oversell, 2); // I, J
  assert.equal(s.over, 1); // H
  assert.equal(s.siteOnly, 1); // J
  assert.equal(s.stockDiff, 7);
  assert.equal(s.outOfStock, s.stockout);
  assert.equal(s.inSync, 3); // A, D, E (F is dupe-only, so it is listed)
});

test("sort: stockout → under → oversell → over → price-only → dupe-only → missing; bigger gap first", () => {
  assert.deepEqual(
    rep.rows.map((r) => r.kod),
    ["L", "C", "M", "G", "J", "I", "H", "B", "F", "Z"],
  );
});

test("filters: stock only (default), price only, all (stock or price), missing", () => {
  const k = (f: Parameters<typeof filterRows>[1]) => filterRows(rep.rows, f).map((r) => r.kod);
  assert.deepEqual(k("stock"), ["L", "C", "M", "G", "J", "I", "H"]);
  assert.deepEqual(k("price"), ["M", "B"]);
  assert.deepEqual(k("all"), ["L", "C", "M", "G", "J", "I", "H", "B"]);
  assert.deepEqual(k("missing"), ["Z"]);
});

test("no quantity column → no stock comparison and no site-only rows", () => {
  const noQty = input.map((r) => ({ ...r, quantity: null }));
  const r = reconcile(noQty, live, dupes);
  assert.equal(r.summary.stockDiff, 0);
  assert.equal(r.summary.siteOnly, 0);
  assert.ok(r.rows.every((row) => row.stockRisk == null && row.qtyDelta == null));
  assert.equal(r.summary.priceDrift, 2);
});

test("siteOnly can be switched off explicitly", () => {
  const r = reconcile(input, live, dupes, { siteOnly: false });
  assert.equal(r.summary.siteOnly, 0);
  assert.equal(r.summary.oversell, 1);
});

test("CSV: header, ; delimiter, quoting, one line per row", () => {
  const rows = filterRows(rep.rows, "stock");
  rows[0] = { ...rows[0], name: 'Уиски "Специално"; 0.7' };
  const csv = rowsToCsv(rows).split("\r\n");
  assert.equal(csv.length, rows.length + 1);
  assert.ok(csv[0].startsWith("Код;Продукт;Група;Склад (бр.);Сайт (бр.);Разлика (сайт - склад)"));
  assert.ok(csv[1].startsWith('L;"Уиски ""Специално""; 0.7";;6;-3;-6;Изчерпан в сайта;12.00;12.00;;;112'));
});

test("links: CloudCart admin + dashboard", () => {
  assert.equal(cloudcartAdminProductUrl("https://drinkbring.com/", 42), "https://drinkbring.com/admin/products/edit/42");
  assert.equal(dashboardProductHref(42), "/competitors?q=42");
});
