/** Unit test: /competitors product search (?q=) normalisation + matching.
 *  Pure functions, no DB, no network.  npx tsx --test scripts/_competitor-search.test.mts */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  foldSearchText,
  transliterateBg,
  parseSearchQuery,
  buildSearchHaystack,
  matchesSearch,
  cleanSearchQuery,
  volumeMlFromName,
  sizeRank,
  type ParsedSearch,
} from "../src/lib/competitor-search";

function hits(name: string, q: string, ...codes: Array<string | number | null>) {
  const parsed = parseSearchQuery(q) as ParsedSearch;
  assert.ok(parsed, `query "${q}" should parse`);
  return matchesSearch(buildSearchHaystack(name, ...codes), parsed);
}

test("foldSearchText: case, accents, apostrophes, spaces, decimals", () => {
  assert.equal(foldSearchText("  Jack Daniel's   Old No.7 "), "jack daniels old no 7");
  assert.equal(foldSearchText("Moët & Chandon"), "moet chandon");
  assert.equal(foldSearchText("Уиски 0,70л"), "уиски 0.70л");
  // Cyrillic й must survive accent stripping.
  assert.equal(foldSearchText("Мерлой"), "мерлой");
});

test("transliterateBg: streamlined BG -> Latin", () => {
  assert.equal(transliterateBg("чивас"), "chivas");
  assert.equal(transliterateBg("щъркел"), "shtarkel");
  assert.equal(transliterateBg("jack"), "jack");
});

test("parseSearchQuery: empty / punctuation-only means no search", () => {
  assert.equal(parseSearchQuery(""), null);
  assert.equal(parseSearchQuery("   "), null);
  assert.equal(parseSearchQuery(" -- , "), null);
  assert.equal(parseSearchQuery(undefined), null);
});

test("cleanSearchQuery keeps casing, collapses spaces, caps length", () => {
  assert.equal(cleanSearchQuery("  Chivas    Regal "), "Chivas Regal");
  assert.equal(cleanSearchQuery("x".repeat(200)).length, 80);
});

test("all words, any order, case-insensitive", () => {
  assert.ok(hits("Chivas Regal 18 YO 0.70л", "chivas 18"));
  assert.ok(hits("Chivas Regal 18 YO 0.70л", "18   CHIVAS"));
  assert.ok(hits("Chivas Regal 18 YO 0.70л", "regal chiv"));
  assert.ok(!hits("Chivas Regal 12 YO 0.70л", "chivas 18"));
  assert.ok(!hits("Jameson Irish Whiskey", "chivas"));
});

test("Cyrillic input finds Latin names (alias map + transliteration)", () => {
  assert.ok(hits("Chivas Regal 18 YO", "чивас 18"));
  assert.ok(hits("Johnnie Walker Black Label", "джони уокър"));
  assert.ok(hits("Macallan 12 Double Cask", "макалан"));
  // Plain transliteration for a word with no alias entry.
  assert.ok(hits("Bacardi Carta Blanca", "бакарди"));
});

test("Latin input finds Cyrillic names", () => {
  assert.ok(hits("Ракия Бургас 63 0.70л", "burgas"));
});

test("generic category words are optional next to a real word", () => {
  assert.ok(hits("Chivas Regal 18 YO", "уиски chivas"));
  assert.ok(hits("Chivas Regal 18 YO", "chivas whisky"));
  // ...but a query made only of generic words must still match them.
  assert.ok(hits("Уиски Chivas Regal", "уиски"));
  assert.ok(!hits("Jameson Irish", "уиски"));
});

test("Код/SKU and CloudCart id: exact, or partial from 4 characters", () => {
  assert.ok(hits("Chivas Regal 18 YO", "8548", "8548"));
  assert.ok(hits("Chivas Regal 18 YO", "DB-10234", "DB-10234"));
  assert.ok(hits("Chivas Regal 18 YO", "1023", "DB-10234"));
  // A short number never matches inside an id ("18" vs id 4182).
  assert.ok(!hits("Chivas Regal 12 YO", "chivas 18", "4182"));
});

test("decimal volumes: 0,7 finds 0.70л", () => {
  assert.ok(hits("Jameson 0.70л", "jameson 0,7"));
});

test("volumeMlFromName + sizeRank put miniatures last", () => {
  assert.equal(volumeMlFromName("Chivas Regal 12 YO 0.70л"), 700);
  assert.equal(volumeMlFromName("Chivas Regal 12 YO 1л"), 1000);
  assert.equal(volumeMlFromName("Chivas Regal 12 YO 50ml"), 50);
  assert.equal(volumeMlFromName("Chivas Regal 12 YO 200 мл"), 200);
  assert.equal(volumeMlFromName("Chivas 5cl"), 50);
  assert.equal(volumeMlFromName("Chivas Regal 12 YO"), null);
  assert.equal(sizeRank(50), 1);
  assert.equal(sizeRank(700), 0);
  assert.equal(sizeRank(null), 0);
});
