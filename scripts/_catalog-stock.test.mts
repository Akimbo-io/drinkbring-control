// npx tsx --test scripts/_catalog-stock.test.mts
// Stock tracking is ON by default for every product the dashboard creates
// (client, 28 Oct 2026). Pure functions only: no network, nothing touches CloudCart.
import test from "node:test";
import assert from "node:assert/strict";
import {
  stockTrackingFor,
  createQuantityFor,
  isQuantityKnown,
  stockNotice,
  updateQuantityFor,
} from "../src/lib/catalog-stock";
import {
  buildProductCreateAttrs,
  DEFAULT_PRODUCT_TRACKING,
  patchVariantQuantity,
} from "../src/lib/cloudcart";

test("tracking defaults to yes when nothing is said", () => {
  assert.equal(stockTrackingFor({}), "yes");
  assert.equal(stockTrackingFor({ quantity: 5 }), "yes");
  assert.equal(stockTrackingFor({ sellWithoutStock: false }), "yes");
  assert.equal(stockTrackingFor({ sellWithoutStock: null }), "yes");
});

test("only an explicit opt-out turns tracking off", () => {
  assert.equal(stockTrackingFor({ sellWithoutStock: true }), "no");
});

test("an old client's trackStock:false no longer switches tracking off", () => {
  // Older review tabs sent `trackStock: false` on every create.
  const legacy = { trackStock: false, quantity: 3 } as unknown as Parameters<typeof stockTrackingFor>[0];
  assert.equal(stockTrackingFor(legacy), "yes");
});

test("variant quantity: real sheet value, clamped; unknown = 0", () => {
  assert.equal(createQuantityFor({ quantity: 12 }), 12);
  assert.equal(createQuantityFor({ quantity: 2.6 }), 3);
  assert.equal(createQuantityFor({ quantity: -4 }), 0);
  assert.equal(createQuantityFor({ quantity: 0 }), 0);
  assert.equal(createQuantityFor({ quantity: null }), 0);
  assert.equal(createQuantityFor({}), 0);
  assert.equal(createQuantityFor({ quantity: Number.NaN }), 0);
});

test("isQuantityKnown treats 0 as known and null/NaN as unknown", () => {
  assert.equal(isQuantityKnown(0), true);
  assert.equal(isQuantityKnown(7), true);
  assert.equal(isQuantityKnown(null), false);
  assert.equal(isQuantityKnown(undefined), false);
  assert.equal(isQuantityKnown(Number.NaN), false);
});

test("review notice: unknown / zero quantity warns while tracking is on", () => {
  assert.equal(stockNotice({ quantity: null }), "unknown");
  assert.equal(stockNotice({}), "unknown");
  assert.equal(stockNotice({ quantity: 0 }), "zero");
  assert.equal(stockNotice({ quantity: 4 }), null);
  // Opted out: no out-of-stock risk, so no notice.
  assert.equal(stockNotice({ quantity: null, sellWithoutStock: true }), null);
});

test("createProduct payload sends tracking yes by default", () => {
  assert.equal(DEFAULT_PRODUCT_TRACKING, "yes");
  const attrs = buildProductCreateAttrs({ name: "Уиски Test 700ml", categoryId: 1 });
  assert.equal(attrs.tracking, "yes");
});

test("createProduct payload respects an explicit tracking value", () => {
  assert.equal(buildProductCreateAttrs({ name: "X", categoryId: 1, tracking: "no" }).tracking, "no");
  assert.equal(buildProductCreateAttrs({ name: "X", categoryId: 1, tracking: "yes" }).tracking, "yes");
});

test("route wiring: default review row creates a tracked product", () => {
  // What the review sheet sends for an untouched row.
  const body = { quantity: null, sellWithoutStock: false };
  const attrs = buildProductCreateAttrs({
    name: "Вино Test",
    categoryId: 274,
    tracking: stockTrackingFor(body),
  });
  assert.equal(attrs.tracking, "yes");
  assert.equal(createQuantityFor(body), 0);
});

// --- Update in place: the sheet count must reach an EXISTING product ---------
// Iva, Sep-Oct 2026: the dashboard said "обновен" while the shop kept the old
// count (Au Vodka, code 22262, stayed at 0). The update path wrote price and
// text only.

test("update: a sheet count that differs from the shop is written", () => {
  assert.equal(updateQuantityFor(5, 0), 5); // the Au Vodka case
  assert.equal(updateQuantityFor(2, 7), 2);
});

test("update: sold out in the warehouse reaches the shop too", () => {
  assert.equal(updateQuantityFor(0, 4), 0);
});

test("update: nothing is written when the shop already shows that count", () => {
  assert.equal(updateQuantityFor(5, 5), null);
  assert.equal(updateQuantityFor(0, 0), null);
});

test("update: a blank quantity cell never zeroes an existing product", () => {
  assert.equal(updateQuantityFor(null, 3), null);
  assert.equal(updateQuantityFor(undefined, 3), null);
  assert.equal(updateQuantityFor(Number.NaN, 3), null);
});

test("update: the count is clamped to a non-negative whole number", () => {
  assert.equal(updateQuantityFor(2.6, 0), 3);
  assert.equal(updateQuantityFor(-4, 2), 0);
  assert.equal(updateQuantityFor(-4, 0), null);
});

test("update: an unknown shop count still gets the sheet count", () => {
  assert.equal(updateQuantityFor(3, null), 3);
  assert.equal(updateQuantityFor(0, null), 0);
});

test("patchVariantQuantity refuses a bad count before any request is made", async () => {
  await assert.rejects(patchVariantQuantity(1, -1), /invalid stock quantity/);
  await assert.rejects(patchVariantQuantity(1, 2.5), /invalid stock quantity/);
  await assert.rejects(patchVariantQuantity(1, Number.NaN), /invalid stock quantity/);
});
