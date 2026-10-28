/** Unit test: precise matching for the catalog's competitor price lookup
 *  (query parser, quotes, numbers, volumes, Cyrillic, tiers, highlighting).
 *  Pure functions, no DB, no network.
 *  npx tsx --test scripts/_competitor-offer-match.test.mts */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseOfferQuery,
  gradeOffer,
  highlightName,
  TIER_RANK,
  type OfferQuery,
} from "../src/lib/competitor-offer-match";

function q(raw: string): OfferQuery {
  const parsed = parseOfferQuery(raw);
  assert.ok(parsed, `query ${raw} should parse`);
  return parsed;
}
function grade(name: string, raw: string, volumeMl: number | null = null) {
  return gradeOffer(name, volumeMl, q(raw));
}
const raws = (toks: Array<{ raw: string }>) => toks.map((t) => t.raw);

test("parser: loose words, numbers and generic words", () => {
  const p = q("Уиски Chivas Regal 12");
  assert.deepEqual(raws(p.words), ["chivas", "regal", "12"]); // "уиски" is optional
  assert.deepEqual(raws(p.sequence), ["chivas", "regal", "12"]);
  assert.equal(p.volumeMl, null);
  assert.equal(p.quoted, false);
  assert.deepEqual(p.phrases, []);
});

test("parser: a query of only generic words still requires them", () => {
  const p = q("уиски");
  assert.deepEqual(raws(p.words), ["уиски"]);
});

test("parser: Google-style quotes, straight and Bulgarian", () => {
  const p = q('"chivas regal 12" mizunara');
  assert.equal(p.quoted, true);
  assert.equal(p.phrases.length, 1);
  assert.deepEqual(raws(p.phrases[0]), ["chivas", "regal", "12"]);
  assert.deepEqual(raws(p.words), ["mizunara"]);

  const bg = q("„Чивас Регал“ 18");
  assert.deepEqual(raws(bg.phrases[0]), ["чивас", "регал"]);
  assert.deepEqual(raws(bg.words), ["18"]);

  // Unclosed quote while typing: the rest is the phrase.
  const open = q('"johnnie walker bl');
  assert.deepEqual(raws(open.phrases[0]), ["johnnie", "walker", "bl"]);
});

test("parser: volumes in every common spelling", () => {
  assert.equal(q("macallan 12 0,7л").volumeMl, 700);
  assert.equal(q("macallan 12 0.7").volumeMl, 700); // bare decimal = litres
  assert.equal(q("macallan 12 700ml").volumeMl, 700);
  assert.equal(q("macallan 12 70 cl").volumeMl, 700);
  assert.equal(q("jameson 1L").volumeMl, 1000);
  assert.equal(q("jameson 1 литър").volumeMl, 1000);
  assert.equal(q("jameson 1.75").volumeMl, 1750);
  assert.equal(q("jameson 50мл").volumeMl, 50);
  // The volume is not also a required number.
  assert.deepEqual(raws(q("macallan 12 0,7л").words), ["macallan", "12"]);
});

test("parser: age suffixes fold into the number", () => {
  assert.deepEqual(raws(q("glenfiddich 12 years old").words), ["glenfiddich", "12"]);
  assert.deepEqual(raws(q("glenfiddich 12yo").words), ["glenfiddich", "12"]);
  assert.deepEqual(raws(q("гленфидик 12г.").words), ["гленфидик", "12"]);
});

test("parser: empty or punctuation-only input is null", () => {
  assert.equal(parseOfferQuery(""), null);
  assert.equal(parseOfferQuery('""'), null);
  assert.equal(parseOfferQuery(" - / "), null);
});

test("numbers match whole: 12 is not 18, 120 or 1.2", () => {
  assert.equal(grade("Chivas Regal 12 YO 0.7L", "chivas regal 12"), "exact");
  assert.equal(grade("Chivas Regal 18 YO 0.7L", "chivas regal 12"), "similar");
  assert.equal(grade("Chivas Regal 120th Anniversary", "chivas regal 12"), "similar");
  assert.equal(grade("Chivas Regal 1.2", "chivas regal 12"), "similar");
  assert.equal(grade("Chivas Regal 12YO", "chivas regal 12"), "exact");
  assert.equal(grade("Уиски Chivas Regal 12 г. 40%", "chivas regal 12"), "exact");
  assert.equal(grade("Chivas Regal 12 Years Old", "chivas regal 12 years"), "exact");
});

test("every meaningful word must be present", () => {
  assert.equal(grade("Chivas Regal Mizunara", "chivas regal 12"), "similar");
  assert.equal(grade("Johnnie Walker Black Label 12", "johnnie walker blue label"), "similar");
  assert.equal(grade("Johnnie Walker Blue Label", "johnnie walker blue label"), "exact");
  // Any order is fine but ranks below the exact phrase.
  assert.equal(grade("Regal Chivas 12", "chivas regal 12"), "words");
  assert.equal(grade("Chivas 12 Regal", "chivas regal 12"), "words");
  // Generic words in the query are optional.
  assert.equal(grade("Chivas Regal 12", "уиски chivas regal 12"), "exact");
});

test("release year must match exactly", () => {
  assert.equal(grade("Glenfiddich 2004 Vintage", "glenfiddich 2004"), "exact");
  assert.equal(grade("Glenfiddich Vintage 2004", "glenfiddich 2004"), "words");
  assert.equal(grade("Glenfiddich Vintage 2005", "glenfiddich 2004"), "similar");
});

test("volume: 0.7 and 1 L are told apart; unknown volume passes", () => {
  assert.equal(grade("Jameson 0.7L", "jameson 1L"), "similar");
  assert.equal(grade("Jameson 1L", "jameson 1L"), "exact");
  // The stored volume wins over the name.
  assert.equal(grade("Jameson", "jameson 0,7", 700), "exact");
  assert.equal(grade("Jameson", "jameson 0,7", 1000), "similar");
  // No volume anywhere: cannot contradict, so it stays.
  assert.equal(grade("Jameson Irish Whiskey", "jameson 0.7"), "exact");
  // A volume in the name does not count as a required number.
  assert.equal(grade("Jameson 700 ml", "jameson"), "exact");
});

test("quotes: the phrase must appear in order", () => {
  assert.equal(grade("Chivas Regal 12 YO", '"chivas regal 12"'), "exact");
  assert.equal(grade("Regal Chivas 12", '"chivas regal 12"'), "similar");
  assert.equal(grade("Chivas Regal Extra 12", '"chivas regal 12"'), "similar");
  // Words outside the quotes are required but may be anywhere.
  assert.equal(grade("Chivas Regal 12 Box", '"chivas regal 12" box'), "exact");
  assert.equal(grade("Chivas Regal 12 Gift Box", '"chivas regal 12" box'), "words");
  assert.equal(grade("Gift Box Chivas Regal 12", '"chivas regal 12" box'), "words");
  // Generic words inside quotes are skipped on both sides.
  assert.equal(grade("Chivas Regal Blended Scotch Whisky 12", '"chivas regal whisky 12"'), "similar");
  assert.equal(grade("Chivas Regal Whisky 12", '"chivas regal 12"'), "exact");
});

test("Cyrillic: transliteration and brand aliases on both sides", () => {
  // Cyrillic query, Latin name (transliteration).
  assert.equal(grade("Chivas Regal 12", "чивас регал 12"), "exact");
  // Latin query, Cyrillic name (alias map: джони -> johnnie, уокър -> walker).
  assert.equal(grade("Уиски Джони Уокър Блек Лейбъл", "johnnie walker"), "exact");
  // Cyrillic query, Cyrillic name.
  assert.equal(grade("Джак Даниелс 0,7л", "джак даниелс"), "exact");
  // Cyrillic numbers still need to match.
  assert.equal(grade("Чивас Регал 18 г.", "чивас регал 12"), "similar");
});

test("apostrophes, accents and plurals", () => {
  assert.equal(grade("Jack Daniel's Old No.7", "jack daniels old no 7"), "exact");
  assert.equal(grade("Jack Daniel's Old No.7", "jack daniels no 7"), "words");
  assert.equal(grade("Jack Daniel's Old No.7", "jack daniels no 8"), "similar");
  assert.equal(grade("Moët & Chandon Brut Impérial", "moet chandon brut imperial"), "exact");
  assert.equal(grade("Gordon's London Dry", "gordons"), "exact");
});

test("half-typed words of 4+ letters still match (prefix), shorter ones do not", () => {
  assert.equal(grade("Glenfiddich 12", "glenfid 12"), "words");
  assert.equal(grade("Ginger Ale", "gin"), "similar");
  // No prefix matching inside quotes.
  assert.equal(grade("Glenfiddich 12", '"glenfid 12"'), "similar");
});

test("tier ranking order", () => {
  assert.ok(TIER_RANK.exact < TIER_RANK.words);
  assert.ok(TIER_RANK.words < TIER_RANK.similar);
});

test("highlightName flags the matched words and keeps the original text", () => {
  const segs = highlightName("Уиски Chivas Regal 12YO 0,7л", q("chivas regal 12 0.7"));
  assert.equal(segs.map((s) => s.text).join(""), "Уиски Chivas Regal 12YO 0,7л");
  assert.deepEqual(
    segs.filter((s) => s.hit).map((s) => s.text),
    ["Chivas", "Regal", "12YO", "0,7л"],
  );
  const none = highlightName("Chivas Regal 18", null);
  assert.deepEqual(none, [{ text: "Chivas Regal 18", hit: false }]);
  const partial = highlightName("Chivas Regal 18", q("chivas 12"));
  assert.deepEqual(
    partial.filter((s) => s.hit).map((s) => s.text),
    ["Chivas"],
  );
});
