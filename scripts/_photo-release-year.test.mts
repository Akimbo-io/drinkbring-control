/**
 * Pins the release-year fix: the client's "Lagavulin 12 Special Release 2023"
 * got a different year's bottle, because nothing compared the YEAR (the age
 * check sees "12" = "12"), the checks read only the image URL (many hosts use
 * random file names; the year sits in the result title), and "0.7/56.4" from the
 * supplier sheet survived into the query.
 *
 *   1. year extraction (product names, URLs, result text);
 *   2. a candidate naming a different year is rejected, by URL or by title text;
 *      same year / no year is kept;
 *   3. the "volume/ABV" pair is stripped, so "0.7/40" is no longer a 40-year age;
 *   4. competitor-shop rows of another year are dropped, the right year ranks first.
 *
 * Offline, free, instant: no network, no AI.
 *
 * Run: npx tsx --test scripts/_photo-release-year.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  namesDifferentProduct,
  namesDifferentYear,
  productAgeStatements,
  productReleaseYears,
  sourceSearchQuery,
  yearsNamedIn,
} from "../src/lib/image-search";
import { orderMatchedRows, orderNameRows, type CompetitorPhotoRow } from "../src/lib/competitor-photos";

const SHEET = "ЛАГАВУЛИН 12Г. СПЕШЪЛ РИЛИЙЗ 2023 0.7/56.4";
const SHOP = "Уиски Lagavulin 12 years Special Release 2023 700ml 56.4%";

/* ---------- 1. year extraction ---------- */

test("release year from the product name", () => {
  assert.deepEqual([...productReleaseYears(SHEET)], [2023]);
  assert.deepEqual([...productReleaseYears(SHOP)], [2023]);
  assert.deepEqual([...productReleaseYears("ЛАГАВУЛИН 12Г. ЛИМИТЕТ ЕД.2022  0.7/57.3")], [2022]);
  assert.deepEqual([...productReleaseYears("Glenfiddich 12 Special Reserve")], []);
  assert.deepEqual([...productReleaseYears("ГЛЕНФИДИХ 12г 0.7/40")], []);
  // Only 1950..2039 counts.
  assert.deepEqual([...productReleaseYears("Something 1949 and 2040")], []);
});

test("things that only look like a year are ignored", () => {
  assert.deepEqual([...yearsNamedIn("/wp-content/uploads/2024/03/lagavulin-12.jpg")], []);
  assert.deepEqual([...yearsNamedIn("/img/lagavulin-12-700x2000.jpg")], []);
  assert.deepEqual([...yearsNamedIn("/img/2000px-lagavulin.png")], []);
  assert.deepEqual([...yearsNamedIn("/c_fill,w_2000/lagavulin.jpg")], []);
  assert.deepEqual([...yearsNamedIn("posted 2024-01-15")], []);
  assert.deepEqual([...yearsNamedIn("/uploads/2024/03/lagavulin-12-sr-2022.jpg")], [2022]);
});

/* ---------- 2. different year rejected, same / no year kept ---------- */

test("a URL naming a different release year is rejected", () => {
  assert.equal(namesDifferentYear(SHEET, "https://shop.example/img/lagavulin-12-special-release-2022.jpg"), true);
  assert.equal(namesDifferentProduct(SHEET, "https://shop.example/img/lagavulin-12-special-release-2022.jpg"), true);
  assert.equal(namesDifferentProduct(SHOP, "https://shop.example/Lagavulin-12-Jahre-Special-Release-2021-0-7.jpg"), true);
});

test("a random file name with a different year in the result TEXT is rejected", () => {
  const url = "https://vinaritrade.com/UserFiles/products/C09EDDD6-BD00-9063-2D40-96B8DEE1578B.jpg";
  assert.equal(namesDifferentProduct(SHEET, url), false); // the URL alone says nothing
  assert.equal(
    namesDifferentProduct(SHEET, url, "Lagavulin 12 Year Old Special Release 2022 https://vinaritrade.com/lagavulin-12-sr-2022"),
    true,
  );
  // Bing-style proxy candidate: only the caption + page link can tell.
  const proxy = "https://ts1.mm.bing.net/th?id=OIP.aB6xIb0WKChnaDwq1bf6oAAAAA&pid=Api&w=1254&h=1254&rs=1";
  assert.equal(namesDifferentProduct(SHEET, proxy, "https://whisky.example/p/lagavulin-2022-release Lagavulin 12 SR"), true);
});

test("the same year, or no year at all, is kept", () => {
  assert.equal(
    namesDifferentProduct(SHEET, "https://www.spirituosenwelt.at/pic/Lagavulin-12-Jahre-Special-Release-2023-0-7-Liter-56-4-Vol-.17749_1.jpg"),
    false,
  );
  assert.equal(namesDifferentProduct(SHEET, "https://x.example/a.jpg", "Lagavulin 12 Special Release 2023 | Whisky Shop"), false);
  assert.equal(namesDifferentProduct(SHEET, "https://x.example/a.jpg", "Lagavulin 12 Year Old Special Release"), false);
  // An upload-date folder is not a release year.
  assert.equal(namesDifferentProduct(SHEET, "https://x.example/wp-content/uploads/2024/02/lagavulin-12.jpg"), false);
  // A product without a year never rejects on year.
  assert.equal(namesDifferentYear("Lagavulin 12 Special Release", "https://x.example/lagavulin-12-sr-2022.jpg"), false);
});

test("a year in the URL cannot excuse a different year in the text, and the host is ignored", () => {
  assert.equal(
    namesDifferentProduct(SHEET, "https://x.example/lagavulin-12-2023.jpg", "Lagavulin 12 Special Release 2021"),
    true,
  );
  assert.equal(namesDifferentProduct(SHEET, "https://x.example/a.jpg", "https://shop2022.example/lagavulin Lagavulin 12"), false);
});

test("age and edition checks also read the result text", () => {
  const url = "https://x.example/9f8e7d.jpg";
  assert.equal(namesDifferentProduct("Chivas Regal 18", url, "Chivas Regal 12 Year Old 1L"), true);
  assert.equal(namesDifferentProduct("Monkey Shoulder", url, "Smokey Monkey Blended Malt"), true);
  assert.equal(namesDifferentProduct("Chivas Regal 18", url, "Chivas Regal 18 Year Old Gold Signature"), false);
});

/* ---------- 3. the volume/ABV pair ---------- */

test("the supplier-sheet volume/ABV pair is stripped from the query", () => {
  const q = sourceSearchQuery(SHEET, "Уиски");
  assert.ok(!/0\.7|56\.4|\/|56/.test(q), q);
  assert.ok(q.includes("2023"), q);
  const q2 = sourceSearchQuery("ГЛЕНФИДИХ 12г 0.7/40", "Уиски");
  assert.ok(!/0\.7|40|\//.test(q2), q2);
  assert.ok(!/1Л|40/.test(sourceSearchQuery("Уиски Four Roses 1Л/40", "Уиски")));
});

test("0.7/40 is no longer read as a 40-year age", () => {
  assert.deepEqual([...productAgeStatements("ГЛЕНФИДИХ 12г 0.7/40")], [12]);
  assert.deepEqual([...productAgeStatements(SHEET)], [12]);
  assert.deepEqual([...productAgeStatements("Уиски Four Roses 1Л/40")], []);
  assert.deepEqual([...productAgeStatements("ВИНО X 0,75/13.5")], []);
  // Ages written with a slash in a set name are left alone.
  assert.deepEqual([...productAgeStatements("Glenfiddich 12/15/18 trio")].sort((a, b) => a - b), [12, 15, 18]);
});

/* ---------- 4. competitor-shop rows ---------- */

const row = (image: string, name: string, scraped_at: string, match_confidence?: number): CompetitorPhotoRow => ({
  image, name, volume_ml: 700, scraped_at, match_confidence,
});

test("matched rows: a different year is dropped, the right year ranks ahead of no year", () => {
  const out = orderMatchedRows(
    [
      row("https://pd.example/sr2019.jpg", "Lagavulin 12 YO Special Release 2019 0.7L", "2026-10-20T00:00:00Z", 0.99),
      row("https://pd.example/sr2022.jpg", "Lagavulin 12 YO Special Release 2022 0.7L", "2026-10-20T00:00:00Z", 0.99),
      row("https://a.example/noyear.jpg", "Lagavulin 12 Special Release 0.7L", "2026-10-20T00:00:00Z", 0.95),
      row("https://b.example/sr2023.jpg", "Lagavulin 12 Special Release 2023 0.7L 56.4%", "2026-09-01T00:00:00Z", 0.8),
    ],
    SHEET,
  );
  assert.deepEqual(out, ["https://b.example/sr2023.jpg", "https://a.example/noyear.jpg"]);
});

test("matched rows: a product without a year keeps the old order (confidence, then newest)", () => {
  const out = orderMatchedRows(
    [
      row("https://a.example/1.jpg", "Lagavulin 12 Special Release 2022", "2026-09-01T00:00:00Z", 0.9),
      row("https://a.example/2.jpg", "Lagavulin 12 Special Release", "2026-10-01T00:00:00Z", 0.9),
    ],
    "Lagavulin 12 Special Release",
  );
  assert.deepEqual(out, ["https://a.example/2.jpg", "https://a.example/1.jpg"]);
});

test("name rows: a different year is dropped, the right year ranks first", () => {
  const ours = "Уиски Lagavulin 12 years Special Release 2023 700ml";
  const out = orderNameRows(ours, [
    row("https://s1.example/noyear.jpg", "Уиски Lagavulin 12 years Special Release 700ml", "2026-10-21T00:00:00Z"),
    row("https://s2.example/sr2022.jpg", "Уиски Lagavulin 12 years Special Release 2022 700ml", "2026-10-21T00:00:00Z"),
    row("https://s3.example/sr2023.jpg", "Уиски Lagavulin 12 years Special Release 2023 700ml", "2026-10-01T00:00:00Z"),
  ]);
  assert.ok(!out.includes("https://s2.example/sr2022.jpg"), JSON.stringify(out));
  assert.equal(out[0], "https://s3.example/sr2023.jpg", JSON.stringify(out));
});
