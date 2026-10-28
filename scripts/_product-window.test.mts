/**
 * Recent-product window ("ботовете обработват само продукти от последните 2
 * години или с наличност") and its use in the nightly competitor-match filter.
 * Pure: no Supabase, no CloudCart, no network.
 *
 * Run: npx tsx --test scripts/_product-window.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PRODUCT_WINDOW_MONTHS,
  clampWindowMonths,
  isRecentProduct,
  keepRecentMatch,
  lastChangedLabel,
  oldProductLabel,
  parseProductDate,
  productWindowCutoff,
  productWindowMonths,
  productWindowNote,
  recentProductIds,
} from "../src/lib/product-window";
import { buildIndex, findMatches } from "../src/lib/scrape/matcher.mjs";

const NOW = new Date("2026-10-28T12:00:00Z");
const at = { now: NOW };

// ── the rule ────────────────────────────────────────────────────────────────

test("changed within 24 months = recent; older and sold out = old", () => {
  assert.equal(isRecentProduct({ date_modified: "2025-03-01T10:00:00+00:00", stock_qty: 0 }, at), true);
  // Glenfiddich #6866 from the meeting: last change 2022-01-11, stock 0.
  assert.equal(isRecentProduct({ date_modified: "2022-01-11T08:25:29+00:00", stock_qty: 0 }, at), false);
});

test("stock > 0 always counts as recent, however old the record", () => {
  assert.equal(isRecentProduct({ date_modified: "2019-05-01T00:00:00+00:00", stock_qty: 3 }, at), true);
  assert.equal(isRecentProduct({ date_modified: "2019-05-01T00:00:00+00:00", stock_qty: "2" }, at), true);
  assert.equal(isRecentProduct({ date_modified: "2019-05-01T00:00:00+00:00", quantity: 1 }, at), true);
  // 0, negative and unknown stock do not rescue an old product.
  assert.equal(isRecentProduct({ date_modified: "2019-05-01T00:00:00+00:00", stock_qty: -1 }, at), false);
  assert.equal(isRecentProduct({ date_modified: "2019-05-01T00:00:00+00:00", stock_qty: null }, at), false);
});

test("date_modified falls back to date_added", () => {
  assert.equal(isRecentProduct({ date_modified: null, date_added: "2026-01-05T00:00:00+00:00" }, at), true);
  assert.equal(isRecentProduct({ date_modified: "", date_added: "2020-01-05T00:00:00+00:00" }, at), false);
  // date_modified wins when present, even if date_added is older.
  assert.equal(
    isRecentProduct({ date_modified: "2026-02-01T00:00:00+00:00", date_added: "2018-01-01T00:00:00+00:00" }, at),
    true,
  );
});

test("unknown or garbage date = recent (fail-open)", () => {
  assert.equal(isRecentProduct({}, at), true);
  assert.equal(isRecentProduct({ date_modified: null, date_added: null, stock_qty: 0 }, at), true);
  assert.equal(isRecentProduct({ date_modified: "not a date", stock_qty: 0 }, at), true);
  assert.equal(isRecentProduct({ date_modified: "0000-00-00 00:00:00", stock_qty: 0 }, at), true);
});

test("cutoff edge: exactly 24 months back is still recent, a day earlier is not", () => {
  assert.equal(productWindowCutoff(NOW, 24).toISOString(), "2024-10-28T12:00:00.000Z");
  assert.equal(isRecentProduct({ date_modified: "2024-10-28T12:00:00Z" }, at), true);
  assert.equal(isRecentProduct({ date_modified: "2024-10-27T12:00:00Z" }, at), false);
});

test("SQL-style CloudCart dates parse too", () => {
  assert.equal(parseProductDate("2022-01-11 08:25:29")?.toISOString().slice(0, 10), "2022-01-11");
  assert.equal(isRecentProduct({ date_modified: "2022-01-11 08:25:29", stock_qty: 0 }, at), false);
});

test("a 36-month window keeps a 2.5-year-old product the 24-month window drops", () => {
  const p = { date_modified: "2024-04-01T00:00:00Z", stock_qty: 0 };
  assert.equal(isRecentProduct(p, { now: NOW, months: 24 }), false);
  assert.equal(isRecentProduct(p, { now: NOW, months: 36 }), true);
});

// ── the window length ───────────────────────────────────────────────────────

test("window months: default 24, clamped to 12..36, junk falls back", () => {
  assert.equal(DEFAULT_PRODUCT_WINDOW_MONTHS, 24);
  assert.equal(productWindowMonths(undefined), 24);
  assert.equal(productWindowMonths(""), 24);
  assert.equal(productWindowMonths("abc"), 24);
  assert.equal(productWindowMonths("0"), 24);
  assert.equal(productWindowMonths("36"), 36);
  assert.equal(productWindowMonths("120"), 36); // never more than 3 years
  assert.equal(productWindowMonths("6"), 12);
  assert.equal(clampWindowMonths(30), 30);
  assert.equal(clampWindowMonths(null), null);
});

// ── labels ──────────────────────────────────────────────────────────────────

test("operator labels", () => {
  assert.equal(lastChangedLabel({ date_modified: "2022-01-11T08:25:29+00:00" }), "2022-01-11");
  assert.equal(oldProductLabel("2022-01-11", NOW), "стар продукт (последна промяна преди 4 години)");
  assert.equal(oldProductLabel("2024-02-01", NOW), "стар продукт (последна промяна преди 2 години)");
  assert.equal(
    productWindowNote(24),
    "Ботовете обработват само продукти, променяни през последните 24 месеца или с наличност.",
  );
});

// ── competitor-match filter (nightly cron) ──────────────────────────────────

type P = {
  id: number;
  name: string;
  date_modified: string | null;
  stock_qty: number | null;
};

const CATALOG: P[] = [
  // old + sold out → skipped by the bots
  { id: 6866, name: "Glenfiddich Fire & Cane 0.7L", date_modified: "2022-01-11T08:25:29+00:00", stock_qty: 0 },
  // recent → processed
  { id: 9001, name: "Glenfiddich 15 Solera 0.7L", date_modified: "2026-06-01T10:00:00+00:00", stock_qty: 0 },
  // old record but in stock → processed
  { id: 5200, name: "Jameson Black Barrel 0.7L", date_modified: "2021-03-03T10:00:00+00:00", stock_qty: 12 },
  // legacy row without dates → processed (fail-open)
  { id: 42, name: "Hendricks Orbium Gin 0.7L", date_modified: null, stock_qty: null },
];

test("recentProductIds keeps recent, in-stock and unknown; drops old sold-out", () => {
  const ids = recentProductIds(CATALOG, at);
  assert.deepEqual([...ids].sort((a, b) => a - b), [42, 5200, 9001]);
});

test("competitor match: index over the FULL catalog, old product's offer dropped (not re-routed)", () => {
  const index = buildIndex(CATALOG);
  const recentIds = recentProductIds(CATALOG, at);

  const run = (name: string, ml: number | null) => {
    const candidates = findMatches(name, ml, CATALOG, index) as Array<{ productId: number; confidence: number }>;
    return { best: candidates[0] ?? null, kept: keepRecentMatch(candidates[0], recentIds) };
  };

  // The competitor lists the OLD Glenfiddich: the matcher still recognises
  // it as #6866 (full index), and the filter drops it instead of giving its
  // price to the recent Glenfiddich 15.
  const old = run("Glenfiddich Fire and Cane 700ml", 700);
  assert.equal(old.best?.productId, 6866);
  assert.equal(old.kept.match, null);
  assert.equal(old.kept.skippedOld, true);

  // Recent product → kept.
  const g15 = run("Glenfiddich 15 Solera Reserve 0.7L", 700);
  assert.equal(g15.kept.match?.productId, 9001);
  assert.equal(g15.kept.skippedOld, false);

  // Old record but in stock → kept.
  const jam = run("Jameson Black Barrel", 700);
  assert.equal(jam.kept.match?.productId, 5200);

  // Legacy row without dates → kept (fail-open).
  assert.equal(run("Hendricks Orbium 0.7", 700).kept.match?.productId, 42);

  // No match at all → nothing, and not counted as an old skip.
  assert.deepEqual(keepRecentMatch(undefined, recentIds), { match: null, skippedOld: false });
});
