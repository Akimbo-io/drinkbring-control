/** Unit test: row grouping + drift for the review screen (layout „Б").
 *  Pure functions, no DOM, no network.  npx tsx scripts/_row-group.test.mts */
import assert from "node:assert/strict";
import { rowGroup, rowDrift, dedupState, rowVolume, type ReviewRow } from "../src/lib/sheet-review-store";
import type { DuplicateMatch } from "../src/lib/catalog-dedup";

function row(over: Partial<ReviewRow>): ReviewRow {
  return {
    id: "x",
    name: "n",
    sku: "1",
    category: null,
    categoryId: 0,
    price: null,
    status: "pending",
    description: "",
    ...over,
  };
}

// Not in the shop → "new". Undefined live (check never ran) is also "new".
assert.equal(rowGroup(row({ live: null })), "new");
assert.equal(rowGroup(row({})), "new");

// In the shop, nothing differs → "existing" (don't recreate).
assert.equal(
  rowGroup(row({ price: 20, live: { price: 20, qty: 5, productId: 1 } })),
  "existing",
);

// Price differs → "changed", delta = online − file.
const priceRow = row({ price: 17.5, live: { price: 19.9, qty: 5, productId: 1 } });
assert.equal(rowGroup(priceRow), "changed");
assert.equal(rowDrift(priceRow)?.price?.delta, 2.4);

// Out of stock online while the showroom has some → "changed".
const oosRow = row({ price: 10, quantity: 4, live: { price: 10, qty: 0, productId: 1 } });
assert.equal(rowGroup(oosRow), "changed");
assert.equal(rowDrift(oosRow)?.oos, true);

// Online zero AND showroom zero → not a drift (nothing to flag).
assert.equal(
  rowDrift(row({ price: 10, quantity: 0, live: { price: 10, qty: 0, productId: 1 } })),
  null,
);

// A cent of rounding is not a price change.
assert.equal(
  rowDrift(row({ price: 10.0, live: { price: 10.004, qty: 5, productId: 1 } })),
  null,
);

// Generated content → "ready".
assert.equal(rowGroup(row({ status: "review" })), "ready");
assert.equal(rowGroup(row({ description: "desc" })), "ready");

// Created is terminal.
assert.equal(
  rowGroup(row({ status: "created", live: { price: 1, qty: 1, productId: 1 } })),
  "created",
);

// Drift outranks content: a changed in-shop row that also has a description.
assert.equal(
  rowGroup(row({ price: 5, description: "d", live: { price: 6, qty: 1, productId: 1 } })),
  "changed",
);

// --- Duplicate check (28 Oct 2026): „Нови продукти" holds only genuinely new rows.
function dup(over: Partial<DuplicateMatch>): DuplicateMatch {
  return { productId: 5, name: "Коняк Hennessy XO 700ml. 40%", price: 300, url: null, confidence: 1, tier: "likely", ...over };
}
// Strict name match (no Код match) → "duplicate", never "new".
assert.equal(rowGroup(row({ live: null, duplicate: dup({ verdict: "same", by: "name" }) })), "duplicate");
// Near miss → "possible" („Възможен дубликат").
assert.equal(
  rowGroup(row({ live: null, duplicate: dup({ verdict: "possible", tier: "possible", confidence: 0.5 }) })),
  "possible",
);
// Rows saved before the strict check (no verdict) with any old match → "possible", not "new".
assert.equal(rowGroup(row({ live: null, duplicate: dup({ tier: "likely", confidence: 0.72 }) })), "possible");
assert.equal(dedupState(row({ duplicate: dup({ tier: "possible", confidence: 0.5 }) })), "possible");
// The reviewer's own call beats the automatic check, both ways.
assert.equal(rowGroup(row({ live: null, dedupMark: "duplicate" })), "duplicate");
assert.equal(
  rowGroup(row({ live: null, duplicate: dup({ verdict: "same" }), dedupMark: "not-duplicate" })),
  "new",
);
// A hand-marked duplicate leaves „ready" even with a description…
assert.equal(rowGroup(row({ description: "d", dedupMark: "duplicate" })), "duplicate");
// …but an automatic name match on a row someone already worked on stays „ready".
assert.equal(rowGroup(row({ description: "d", duplicate: dup({ verdict: "same" }) })), "ready");
// A Код match always wins over a name match.
assert.equal(
  rowGroup(row({ price: 20, live: { price: 20, qty: 5, productId: 1 }, duplicate: dup({ verdict: "possible" }) })),
  "existing",
);
// Hidden rows keep their group (the screen filters them; nothing is removed).
assert.equal(rowGroup(row({ live: null, hidden: true })), "new");
// The sheet volume cell is read back out of the specs line.
assert.equal(rowVolume({ specs: "Регион: Риоха · Обем: 0,75 л · Алкохол: 13%" }), "0,75 л");
assert.equal(rowVolume({ specs: null }), null);

console.log("✅ row-group: all assertions passed");
