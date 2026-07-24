/**
 * Reconcile diff-logic checks (pure, no I/O).
 *
 *   npx tsx scripts/_reconcile.test.mts
 *
 * Covers the four things that must never regress: a not-found code is "missing",
 * a real price gap is flagged (a sub-cent one is not), out-of-stock is flagged
 * ONLY when the shop is empty while the showroom isn't, and a reused code is
 * marked as a duplicate.
 */
import assert from "node:assert/strict";
import { reconcile, type ReconcileInput } from "../src/lib/reconcile";
import type { LiveVariant } from "../src/lib/cloudcart";

const v = (sku: string, priceCents: number | null, quantity: number | null): LiveVariant => ({
  sku,
  priceCents,
  quantity,
  productId: 1,
});

const live = new Map<string, LiveVariant>([
  ["A", v("A", 3200, 5)], // in sync with the sheet below
  ["B", v("B", 3170, 4)], // price drift (sheet 25.00 vs live 31.70)
  ["C", v("C", 4500, 0)], // out of stock online, showroom has 2
  ["D", v("D", 1000, 0)], // shop empty AND showroom empty → not flagged
  ["E", v("E", 2000, 3)], // sub-cent price gap → not flagged
  ["F", v("F", 5000, 2)], // duplicate code
]);
const dupes = new Set<string>(["F"]);

const input: ReconcileInput[] = [
  { kod: "A", name: "A", category: null, price: 32.0, quantity: 1 },
  { kod: "B", name: "B", category: null, price: 25.0, quantity: 1 },
  { kod: "C", name: "C", category: null, price: 45.0, quantity: 2 },
  { kod: "D", name: "D", category: null, price: 10.0, quantity: 0 },
  { kod: "E", name: "E", category: null, price: 20.004, quantity: 1 },
  { kod: "F", name: "F", category: null, price: 50.0, quantity: 1 },
  { kod: "Z", name: "Z", category: null, price: 9.0, quantity: 1 }, // not in shop
];

const rep = reconcile(input, live, dupes);
const byKod = new Map(rep.rows.map((r) => [r.kod, r]));

// A + E are fully in sync → not in the drift rows at all.
assert.equal(byKod.has("A"), false, "A is in sync, should not appear");
assert.equal(byKod.has("E"), false, "sub-cent gap should not appear");

// B: price drift, delta = live - sheet = 31.70 - 25.00 = +6.70.
assert.deepEqual(byKod.get("B")!.issues, ["price"]);
assert.equal(byKod.get("B")!.priceDelta, 6.7);

// C: out of stock online while showroom has stock.
assert.deepEqual(byKod.get("C")!.issues, ["oos"]);

// D: shop empty but showroom also empty → no oos, no issue → absent.
assert.equal(byKod.has("D"), false, "no showroom stock → no oos flag");

// F: reused code.
assert.ok(byKod.get("F")!.issues.includes("dupe"), "F should be flagged dupe");

// Z: not in the shop.
assert.deepEqual(byKod.get("Z")!.issues, ["missing"]);
assert.equal(byKod.get("Z")!.livePrice, null);

// Summary tallies.
assert.equal(rep.summary.total, 7);
assert.equal(rep.summary.matched, 6);
assert.equal(rep.summary.missing, 1);
assert.equal(rep.summary.priceDrift, 1); // only B
assert.equal(rep.summary.outOfStock, 1); // only C
assert.equal(rep.summary.inSync, 3); // A + E + D (D's price matches and both stocks are empty)

// Ordering: out-of-stock rows rank ahead of price rows, missing rows last.
const order = rep.rows.map((r) => r.kod);
assert.ok(order.indexOf("C") < order.indexOf("B"), "oos before price");
assert.ok(order.indexOf("Z") === order.length - 1, "missing sorts last");

console.log("✅ reconcile: all assertions passed");
