/**
 * Pins the three photo-search fixes reported by the operator ("the agent doesn't
 * find photos", "some photos are the wrong bottle"):
 *
 *   1. age statements survive into the query, and a candidate whose URL names a
 *      DIFFERENT age (Chivas 12 for the Chivas 18) is rejected;
 *   2. a failed search explains itself in plain Bulgarian;
 *   3. gift sets / boxes are detected and searched as the set.
 *
 * Offline, free, instant.
 *
 * Run: npx tsx --test scripts/_photo-search-fixes.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bingHitMentionsProduct,
  detectGiftSet,
  namesDifferentAge,
  productAgeStatements,
  sourceFailureMessage,
  sourceSearchQuery,
} from "../src/lib/image-search";

/* ---------- 1. numbers in the name ---------- */

test("keeps the age statement in the query, still drops volume and ABV", () => {
  const q = sourceSearchQuery("Уиски Chivas Regal 18 years 700ml", "Уиски");
  assert.equal(q, "Chivas Regal 18 years whisky bottle white background");
  assert.ok(sourceSearchQuery("Уиски Laphroaig 10 years 700ml", "Уиски").startsWith("Laphroaig 10 years"));
  assert.ok(
    sourceSearchQuery("Уиски The Macallan 12 Years Double Cask 700ml 40%", "Уиски").startsWith(
      "The Macallan 12 Years Double Cask",
    ),
  );
  const q2 = sourceSearchQuery("Уиски Ballantine's 17 700 мл 40%", "Уиски");
  assert.ok(q2.startsWith("Ballantine's 17 "), q2);
  assert.ok(!/700|40/.test(q2), q2);
});

test("keeps XO and edition numbers", () => {
  assert.ok(sourceSearchQuery("Коняк Hennessy XO 700ml", "Коняк").startsWith("Hennessy XO"));
  assert.ok(sourceSearchQuery("Уиски Jack Daniel's Old No. 7 1л", "Уиски").startsWith("Jack Daniel's Old No. 7 "));
});

test("Cyrillic volume tokens like 1Л/40 still drop", () => {
  const q = sourceSearchQuery("Уиски Four Roses 1Л/40", "Уиски");
  assert.ok(!/1Л|40/.test(q), q);
});

test("product age statements", () => {
  assert.deepEqual([...productAgeStatements("Уиски Chivas Regal 18 years 700ml")], [18]);
  assert.deepEqual([...productAgeStatements("Уиски Monkey Shoulder 700 ml 40%")], []);
  assert.deepEqual([...productAgeStatements("Chateau Musar 2015")], [], "a vintage is not an age");
});

test("rejects a candidate naming a different age", () => {
  const chivas18 = "Уиски Chivas Regal 18 years 700ml";
  for (const url of [
    "https://shop.example/img/chivas-regal-12-year-old-1l.jpg",
    "https://shop.example/img/ChivasRegal-12yo-70cl.png",
    "https://shop.example/img/chivas_regal_12_years_old.webp",
    "https://shop.example/img/chivas-regal-aged-12.jpg",
    "https://shop.example/img/chivas-regal-12yr.jpg",
  ]) {
    assert.equal(namesDifferentAge(chivas18, url), true, `should reject: ${url}`);
  }
  assert.equal(
    namesDifferentAge("Уиски Laphroaig 10 years 700ml", "https://x.example/laphroaig-quarter-cask-25-year.jpg"),
    true,
  );
});

test("keeps the matching age, and unrelated numbers", () => {
  const chivas18 = "Уиски Chivas Regal 18 years 700ml";
  for (const url of [
    "https://shop.example/img/chivas-regal-18-year-old.jpg",
    "https://shop.example/img/chivas-18yo.png",
    "https://shop.example/img/chivas-regal.jpg",
    "https://shop.example/12/products/700/chivas-regal-bottle.jpg", // bare path numbers
    "https://12-year-shop.example/chivas.jpg", // host is ignored
  ]) {
    assert.equal(namesDifferentAge(chivas18, url), false, `should keep: ${url}`);
  }
});

test("a product without an age never triggers the age guard", () => {
  assert.equal(
    namesDifferentAge("Уиски Johnnie Walker Black Label 700ml", "https://x.example/black-label-12-year-old.jpg"),
    false,
  );
});

/* ---------- 2. failure messages ---------- */

test("each failure has a plain Bulgarian message", () => {
  assert.match(sourceFailureMessage("search_blocked_no_serpapi"), /блокират.*SerpAPI/);
  assert.match(
    sourceFailureMessage("serpapi_error", { engine: "serpapi", status: "error", candidates: [], httpStatus: 429 }),
    /свършиха кредитите/,
  );
  assert.match(
    sourceFailureMessage("serpapi_error", { engine: "serpapi", status: "error", candidates: [], httpStatus: 401 }),
    /не е валиден/,
  );
  assert.match(
    sourceFailureMessage("serpapi_error", {
      engine: "serpapi", status: "error", candidates: [], httpStatus: 200,
      detail: "Your account has run out of searches.",
    }),
    /свършиха кредитите/,
  );
  assert.match(sourceFailureMessage("gate_rejected"), /никоя не е точно този продукт/);
  assert.match(sourceFailureMessage("gate_unavailable"), /OpenAI/);
  for (const r of ["search_blocked_no_serpapi", "serpapi_error", "no_results", "unfetchable", "gate_rejected", "gate_unavailable"] as const) {
    assert.ok(sourceFailureMessage(r).length > 20, r);
  }
});

/* ---------- 3. gift sets ---------- */

test("detects gift sets, boxes and bundles", () => {
  for (const name of [
    "Комплект уиски Four Roses Small Batch 700ml + 2 чаши",
    "Уиски Jameson 700ml подаръчна кутия",
    "Johnnie Walker Black Label Gift Box 700ml",
    "Chivas Regal 12 Gift Set",
    "2 x Jack Daniel's 700ml",
    "Бира Corona 6 pack",
    "Уиски Ballantine's 700ml с 2 чаши",
    "Коняк Hennessy VS в кутия",
  ]) {
    assert.equal(detectGiftSet(name).isSet, true, `should be a set: ${name}`);
  }
});

test("plain bottles are not sets", () => {
  for (const name of [
    "Уиски Chivas Regal 18 years 700ml",
    "Коняк Rémy Martin 1738 XO 700ml",
    "Просеко Le Contesse - Prosecco DOC Extra Dry 1.5л. 11%",
    "Вино Bag in Box Merlot 3л",
    "Ром Bacardi Carta Blanca 1л",
    "Джин Bombay Sapphire 700ml 40%",
  ]) {
    assert.equal(detectGiftSet(name).isSet, false, `not a set: ${name}`);
  }
});

test("glasses are flagged", () => {
  assert.equal(detectGiftSet("Комплект уиски Four Roses Small Batch 700ml + 2 чаши").withGlasses, true);
  assert.equal(detectGiftSet("Jameson Gift Box with 2 glasses").withGlasses, true);
  assert.equal(detectGiftSet("Уиски Jameson 700ml подаръчна кутия").withGlasses, false);
});

test("a set is searched as a set", () => {
  assert.equal(
    sourceSearchQuery("Комплект уиски Four Roses Small Batch 700ml + 2 чаши", "Комплекти"),
    "Four Roses Small Batch whisky gift set box glasses",
  );
  assert.equal(
    sourceSearchQuery("Уиски Johnnie Walker Black Label 700ml подаръчна кутия", "Уиски"),
    "Johnnie Walker Black Label whisky gift set box",
  );
  const q = sourceSearchQuery("2 x Jack Daniel's 700ml", "Уиски");
  assert.ok(q.startsWith("Jack Daniel's") && q.includes("gift set box"), q);
});

/* ---------- 2b. throttled Bing grid ---------- */

test("an off-topic Bing hit (throttled grid) is dropped, a real one is kept", () => {
  const q = "Chivas Regal 18 years whisky bottle white background";
  assert.equal(
    bingHitMentionsProduct(q, "https://aestheticwallpapers.io/wallpaper/40354.jpg https://aestheticwallpapers.io/ pink sky aesthetic"),
    false,
  );
  assert.equal(
    bingHitMentionsProduct(q, "https://cdn.shop.example/p/123.jpg https://shop.example/chivas-18 Chivas Regal 18 Gold Signature"),
    true,
  );
  assert.equal(bingHitMentionsProduct(q, "https://x.example/img/ChivasRegal18.png"), true);
  // Cyrillic-only query: nothing Latin to test, so nothing is dropped.
  assert.equal(bingHitMentionsProduct("Каменица beer bottle white background", "https://x.example/1.jpg"), true);
});

test("a set's glass count is not mistaken for an age", () => {
  assert.deepEqual([...productAgeStatements("Комплект уиски Four Roses Small Batch 700ml + 6 чаши")], []);
});
