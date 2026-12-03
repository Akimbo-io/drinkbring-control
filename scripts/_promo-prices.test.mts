/**
 * Promo prices from the shop API (pure, no network, no DB).
 * Run: npx tsx --test scripts/_promo-prices.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  campaignsWithoutPrices,
  livePromoPrices,
  promoRows,
  type CcDiscountCampaign,
  type CcProductDiscount,
} from "../src/lib/promo-prices";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const entry = (p: Partial<CcProductDiscount>): CcProductDiscount => ({
  product_id: 1, discount_id: 19, customer_group_id: null, active: 1, price: 2040,
  date_start: "2023-08-29 00:00:00", date_end: null, ...p,
});
const campaign = (p: Partial<CcDiscountCampaign>): CcDiscountCampaign => ({
  id: 19, name: "Default Fixed Discount", code: null, order_over: null, active: "yes",
  date_start: "2023-08-29 00:00:00", date_end: null, ...p,
});

test("only promos the public sees right now count, in euro", () => {
  const live = livePromoPrices([
    entry({ product_id: 1, price: 2040 }),
    entry({ product_id: 2, active: 0 }),
    entry({ product_id: 3, date_end: "2023-09-01 00:00:00" }),
    entry({ product_id: 4, date_start: "2027-01-01 00:00:00" }),
    entry({ product_id: 5, customer_group_id: 7 }),
    entry({ product_id: 6, price: 0 }),
    entry({ product_id: 7, price: null }),
  ], NOW);
  assert.deepEqual([...live], [[1, 20.4]]);
});

test("several promo prices on one product: the lowest is the one shown", () => {
  const live = livePromoPrices([entry({ price: 3000 }), entry({ price: 2500 }), entry({ price: 2800 })], NOW);
  assert.equal(live.get(1), 25);
});

test("an ended promo is cleared, a running one kept, an untouched product not written", () => {
  const rows = promoRows(new Map([[1, 20.4]]), [1, 2, 2]);
  assert.deepEqual(rows, [
    { cloudcart_id: 1, discount_price: 20.4 },
    { cloudcart_id: 2, discount_price: null },
  ]);
});

test("nothing is cleared while a campaign we can't price is running", () => {
  assert.deepEqual(promoRows(new Map([[1, 20.4]]), [2], false), [{ cloudcart_id: 1, discount_price: 20.4 }]);
});

test("a campaign with no priced products is reported; coupons, order-over and ended ones are not", () => {
  const names = campaignsWithoutPrices([
    campaign({}),
    campaign({ id: 30, name: "Категория -20%" }),
    campaign({ id: 31, name: "Код", code: "XMAS" }),
    campaign({ id: 32, name: "Над 100", order_over: 10000 }),
    campaign({ id: 33, name: "Спряна", active: "no" }),
    campaign({ id: 34, name: "Минала", date_end: "2023-09-01 00:00:00" }),
  ], [entry({})], NOW);
  assert.deepEqual(names, ["Категория -20%"]);
});
