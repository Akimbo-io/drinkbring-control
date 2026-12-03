/**
 * „За редакция“ inside „За одобрение“ (pure, no network, no DB).
 *
 *   npx tsx --test scripts/_za-redakcia.test.mts
 *
 * Guards: the list is built from a saved batch's rows (Код match, sure name
 * match, deleted products, duplicates in the sheet), which batch counts as the
 * goods sheet, the 24h staleness check, and the product window filter.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { LiveProductMeta, LiveVariant } from "../src/lib/cloudcart";
import type { ReviewRow, ReviewState } from "../src/lib/sheet-review-store";
import {
  buildZaRedakcia,
  compactGoodsState,
  goodsStateFromUpload,
  isGoodsSheet,
  isStale,
  needsRefresh,
  pickGoodsSheet,
  rowIsRecent,
  splitByWindow,
  summarize,
  STALE_AFTER_MS,
  type ZaRow,
  type ZaSnapshot,
} from "../src/lib/za-redakcia";
import { clampWindowMonths, isRecentProduct } from "../src/lib/product-window";

const NOW = new Date("2026-10-28T10:00:00Z");

const v = (sku: string, priceCents: number | null, quantity: number | null, productId: number): LiveVariant => ({
  sku,
  priceCents,
  quantity,
  productId,
});

let seq = 0;
const row = (p: Partial<ReviewRow>): ReviewRow => ({
  id: `r${++seq}`,
  name: p.name ?? `Row ${seq}`,
  sku: null,
  category: null,
  categoryId: 1,
  price: null,
  status: "pending",
  description: "",
  ...p,
});

const state = (rows: ReviewRow[]): ReviewState => ({
  rows,
  mapping: {} as ReviewState["mapping"],
  fileName: "Стоки.xls",
});

function snapshot(variants: LiveVariant[], products: Record<number, Partial<LiveProductMeta>>): ZaSnapshot {
  const bySku = new Map<string, LiveVariant>();
  const dupeSkus = new Set<string>();
  const byProductId = new Map<number, LiveVariant>();
  const variantCount = new Map<number, number>();
  for (const lv of variants) {
    if (lv.productId != null) {
      variantCount.set(lv.productId, (variantCount.get(lv.productId) ?? 0) + 1);
      if (!byProductId.has(lv.productId)) byProductId.set(lv.productId, lv);
    }
    if (!lv.sku) continue;
    if (bySku.has(lv.sku)) dupeSkus.add(lv.sku);
    else bySku.set(lv.sku, lv);
  }
  const map = new Map<number, LiveProductMeta>();
  for (const [id, m] of Object.entries(products)) {
    map.set(Number(id), { name: m.name ?? `P${id}`, dateAdded: m.dateAdded ?? null, dateModified: m.dateModified ?? null });
  }
  return { bySku, dupeSkus, byProductId, variantCount, products: map };
}

const dup = (productId: number, verdict: "same" | "possible" = "same") => ({
  productId,
  name: `P${productId}`,
  price: null,
  url: null,
  confidence: 0.9,
  tier: "likely" as const,
  verdict,
  by: "name" as const,
});

/* --- building the list ---------------------------------------------------- */

const snap = snapshot(
  [
    v("A", 3200, 1, 101), // in sync
    v("B", 3170, 4, 102), // price only
    v("C", 4500, 0, 103), // stockout
    v("D", 1500, 6, 104), // oversell (sheet 0)
    v("X", 1000, 2, 199), // product deleted (not in products map)
    v("", 2000, 0, 105), // SKU-less single variant, matched by name
    v("", 2000, 0, 106), // multi-variant product: name match must be skipped
    v("", 2500, 3, 106),
    v("E", 1000, 1, 107), // reused code (dupe)
    v("E", 1100, 1, 108),
  ],
  {
    101: {}, 102: {}, 103: { dateModified: "2026-09-01 10:00:00" }, 104: {}, 105: {}, 106: {}, 107: {}, 108: {},
  },
);

const sheet = state([
  row({ sku: "A", price: 32, quantity: 1 }),
  row({ sku: "B", name: "Bee", price: 25, quantity: 4 }),
  row({ sku: " C ", price: 45, quantity: 2 }),
  row({ sku: "C", price: 99, quantity: 9 }), // same Код twice: first wins
  row({ sku: "D", price: 15, quantity: 0 }),
  row({ sku: "X", price: 10, quantity: 0 }),
  row({ sku: "NEW1", price: 10, quantity: 5 }), // not in the shop: not listed
  row({ sku: null, name: "By name", price: 20, quantity: 3, duplicate: dup(105) }),
  row({ sku: null, name: "Multi", price: 20, quantity: 3, duplicate: dup(106) }),
  row({ sku: null, name: "Only possible", price: 1, quantity: 3, duplicate: dup(105, "possible") }),
  row({ sku: "E", price: 10, quantity: 4 }),
]);

const built = buildZaRedakcia(sheet, snap);

test("the compact copy of a goods sheet builds the same list, small and still a goods sheet", () => {
  const heavy = state(sheet.rows.map((r) => ({ ...r, description: "Дълго AI описание на продукта. ".repeat(60) })));
  const copy = compactGoodsState(heavy);
  assert.deepEqual(buildZaRedakcia(copy, snap), buildZaRedakcia(heavy, snap));
  assert.equal(isGoodsSheet(copy), true);
  assert.ok(copy.rows.every((r) => r.description === ""), "the AI copy is dropped");
  assert.ok(JSON.stringify(copy).length * 4 < JSON.stringify(heavy).length, "the copy is a fraction of the batch");
  // a sheet that is a goods sheet only through its live shop matches stays one
  const liveOnly = state([row({ sku: "Z", price: 5, quantity: 1, live: { price: 5, qty: 1, productId: 9 } })]);
  assert.equal(isGoodsSheet(compactGoodsState(liveOnly)), true);
});
test("an uploaded stock list feeds the tab; a supplier order or a list without quantities does not", () => {
  const up = (sku: string, inShop: boolean, quantity: number | null = 1) => ({
    name: sku, sku, category: null, brand: null, price: 10, quantity, description: null, country: null,
    volume: null, specs: null, duplicate: null, live: inShop ? { price: 10, qty: 1, productId: 1 } : null,
  }) as unknown as Parameters<typeof goodsStateFromUpload>[0][number];
  const map = {} as ReviewState["mapping"];
  const stock = goodsStateFromUpload([up("A", true, 9), up("B", true, 4), up("N", false)], map, "Стоки.xls");
  assert.ok(stock && isGoodsSheet(stock));
  const list = buildZaRedakcia(stock, snap);
  assert.equal(list.matched, 2);
  assert.equal(list.rows.find((r) => r.kod === "A")?.sheetQty, 9, "the sheet's quantity reaches the comparison");
  assert.equal(goodsStateFromUpload([up("A", true), up("N1", false), up("N2", false)], map, "Поръчка.xls"), null);
  assert.equal(goodsStateFromUpload([up("A", true, null), up("B", true, null)], map, "Цени.xls"), null);
  assert.equal(goodsStateFromUpload([], map, "Празен.xls"), null);
});

const byKod = new Map(built.rows.map((r) => [r.kod ?? r.name, r]));

test("build: only in-shop rows with a stock or price difference are listed", () => {
  assert.equal(byKod.has("A"), false, "in sync");
  assert.equal(byKod.has("NEW1"), false, "new product");
  assert.equal(byKod.has("X"), false, "deleted product");
  assert.equal(byKod.has("Multi"), false, "multi-variant name match");
  assert.equal(byKod.has("Only possible"), false, "possible duplicate is not a match");
  assert.deepEqual(byKod.get("B")?.issues, ["price"]);
  assert.equal(byKod.get("B")?.name, "Bee");
  assert.equal(byKod.get("B")?.priceDelta, 6.7);
  assert.equal(byKod.get("C")?.stockRisk, "stockout");
  assert.equal(byKod.get("C")?.sheetQty, 2, "first C row wins");
  assert.equal(byKod.get("C")?.dateModified, "2026-09-01 10:00:00");
  assert.equal(byKod.get("D")?.stockRisk, "oversell");
});

test("build: a sure name match (#105) is compared and tagged byName", () => {
  const r = byKod.get("By name");
  assert.ok(r);
  assert.equal(r.productId, 105);
  assert.equal(r.stockRisk, "stockout");
  assert.ok(r.issues.includes("byName"));
});

test("build: reused codes are flagged, counts add up, risky rows first", () => {
  assert.ok(byKod.get("E")?.issues.includes("dupe"));
  // matched: A, B, C, D, By name, E (X deleted, Multi/possible skipped)
  assert.equal(built.matched, 6);
  assert.equal(built.inSync, 1);
  assert.equal(built.hasQuantity, true);
  assert.equal(built.rows[0].stockRisk, "stockout");
  assert.equal(built.rows.at(-1)?.kod, "B", "price-only rows come after stock rows");
});

test("build: a sheet without a quantity column compares prices only", () => {
  const s = state([row({ sku: "C", price: 45 }), row({ sku: "B", price: 25 })]);
  const b = buildZaRedakcia(s, snap);
  assert.equal(b.hasQuantity, false);
  assert.deepEqual(b.rows.map((r) => r.kod), ["B"]);
  assert.equal(b.rows[0].qtyDelta, null);
});

test("summarize counts the rows on screen", () => {
  const s = summarize(built.rows);
  assert.equal(s.stockout, 2);
  assert.equal(s.oversell, 1);
  assert.equal(s.priceDrift, 1 + (byKod.get("E")?.issues.includes("price") ? 1 : 0));
});

/* --- which batch is the goods sheet --------------------------------------- */

test("goods sheet = newest batch with products already in the shop", () => {
  const goods = state([row({ sku: "A", live: { price: 32, qty: 1, productId: 101 } })]);
  const onlyNew = state([row({ sku: "N", live: null })]);
  const byName = state([row({ duplicate: dup(105) })]);
  assert.equal(isGoodsSheet(goods), true);
  assert.equal(isGoodsSheet(onlyNew), false);
  assert.equal(isGoodsSheet(byName), true);
  assert.equal(isGoodsSheet(null), false);
  const picked = pickGoodsSheet([
    { id: "old", createdAt: "2026-10-01T00:00:00Z", state: goods },
    { id: "newest-but-new-only", createdAt: "2026-10-27T00:00:00Z", state: onlyNew },
    { id: "mid", createdAt: "2026-10-20T00:00:00Z", state: goods },
  ]);
  assert.equal(picked?.id, "mid");
  assert.equal(pickGoodsSheet([{ createdAt: "2026-10-01T00:00:00Z", state: onlyNew }]), null);
});

/* --- 24h staleness -------------------------------------------------------- */

test("isStale: missing, unreadable or 24h+ old = stale", () => {
  const now = NOW.getTime();
  assert.equal(isStale(null, now), true);
  assert.equal(isStale("not a date", now), true);
  assert.equal(isStale(new Date(now - 60_000).toISOString(), now), false);
  assert.equal(isStale(new Date(now - STALE_AFTER_MS + 1000).toISOString(), now), false);
  assert.equal(isStale(new Date(now - STALE_AFTER_MS).toISOString(), now), true);
  assert.equal(isStale(new Date(now - 3 * STALE_AFTER_MS).toISOString(), now), true);
});

test("needsRefresh: stale check or a batch saved after the last check", () => {
  const now = NOW.getTime();
  const fresh = { checkedAt: new Date(now - 3_600_000).toISOString(), latestBatchSeenAt: "2026-10-27T08:00:00Z" };
  assert.equal(needsRefresh(null, null, now), true);
  assert.equal(needsRefresh(fresh, "2026-10-27T08:00:00Z", now), false);
  assert.equal(needsRefresh(fresh, null, now), false);
  assert.equal(needsRefresh(fresh, "2026-10-28T09:00:00Z", now), true, "newer batch");
  assert.equal(needsRefresh({ ...fresh, latestBatchSeenAt: null }, "2026-10-27T08:00:00Z", now), true);
  assert.equal(
    needsRefresh({ ...fresh, checkedAt: new Date(now - 25 * 3_600_000).toISOString() }, "2026-10-27T08:00:00Z", now),
    true,
    "older than a day",
  );
});

/* --- product window ------------------------------------------------------- */

test("isRecentProduct (shared helper): changed within the window, or has stock", () => {
  const m = (months: number) => ({ months, now: NOW });
  assert.equal(isRecentProduct({ date_modified: "2025-01-01 00:00:00" }, m(24)), true);
  assert.equal(isRecentProduct({ date_modified: "2024-10-27T00:00:00Z" }, m(24)), false);
  assert.equal(isRecentProduct({ date_modified: "2024-10-27T00:00:00Z" }, m(36)), true);
  assert.equal(isRecentProduct({ date_modified: null, date_added: "2026-01-01" }, m(24)), true);
  assert.equal(isRecentProduct({ date_added: "2020-01-01" }, m(24)), false);
  assert.equal(isRecentProduct({ date_added: "2020-01-01", quantity: 2 }, m(24)), true);
  assert.equal(isRecentProduct({ date_added: "2020-01-01", quantity: 0 }, m(24)), false);
  assert.equal(isRecentProduct({}, m(24)), true, "unknown date = fail-open");
  assert.equal(clampWindowMonths(120), 36, "the owner's max is 36");
  assert.equal(clampWindowMonths("30"), 30);
  assert.equal(clampWindowMonths(undefined), null);
});

test("window filter: old products without stock hide, unknown dates never hide", () => {
  const base = (p: Partial<ZaRow>): ZaRow => ({
    kod: "K",
    name: "n",
    category: null,
    productId: 1,
    sheetPrice: 10,
    livePrice: 12,
    priceDelta: 2,
    sheetQty: 0,
    liveQty: 0,
    qtyDelta: 0,
    stockRisk: null,
    issues: ["price"],
    dateAdded: null,
    dateModified: null,
    ...p,
  });
  const oldNoStock = base({ kod: "old", dateAdded: "2019-01-01", dateModified: "2020-01-01" });
  const oldSheetStock = base({ kod: "oldSheet", dateModified: "2020-01-01", sheetQty: 3 });
  const oldSiteStock = base({ kod: "oldSite", dateModified: "2020-01-01", liveQty: 1 });
  const recent = base({ kod: "recent", dateModified: "2026-06-01" });
  const unknown = base({ kod: "unknown" });
  assert.equal(rowIsRecent(oldNoStock, 24, NOW), false);
  assert.equal(rowIsRecent(oldSheetStock, 24, NOW), true);
  assert.equal(rowIsRecent(oldSiteStock, 24, NOW), true);
  assert.equal(rowIsRecent(recent, 24, NOW), true);
  assert.equal(rowIsRecent(unknown, 24, NOW), true);
  const { recent: shown, older } = splitByWindow([oldNoStock, oldSheetStock, recent, unknown], 24, NOW);
  assert.deepEqual(shown.map((r) => r.kod), ["oldSheet", "recent", "unknown"]);
  assert.deepEqual(older.map((r) => r.kod), ["old"]);
});
