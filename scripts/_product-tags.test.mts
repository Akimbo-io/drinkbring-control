// npx tsx --test scripts/_product-tags.test.mts
import test from "node:test";
import assert from "node:assert/strict";
import { generateProductTags, mergeTags, parseAgeYears, parseVolumeMl } from "../src/lib/product-tags";

test("whisky: brand BG+EN, type, origin pair, age, gift box, volume", () => {
  const t = generateProductTags({
    name: "Уиски Laphroaig 25 Years Cask Strength в дървена кутия 700ml . 53.4%",
    category: "Шотландско уиски",
    brand: "Laphroaig",
  });
  for (const x of ["laphroaig", "лафройг", "уиски", "whisky", "шотландско уиски", "scotch whisky", "25 years", "25 годишно", "cask strength", "подаръчна кутия", "700ml", "0.7л"]) {
    assert.ok(t.includes(x), `missing ${x} in ${t.join(", ")}`);
  }
  assert.ok(t.length <= 15);
  assert.ok(t.every((x) => x === x.toLowerCase()));
});

test("wrong category does not leak (gin filed under scotch)", () => {
  const t = generateProductTags({ name: "Джин King Robert II 1l. 43%", category: "Шотландско уиски", brand: "King Robert" });
  assert.ok(t.includes("джин") && t.includes("gin"));
  assert.ok(!t.some((x) => /уиски|scotch/.test(x)), t.join(", "));
});

test("vendor-less brand comes from the name", () => {
  const t = generateProductTags({ name: "Водка Kinbu The Japanese Craft Rice Vodka 700ml. 40%", category: null, brand: null });
  assert.equal(t[0], "kinbu");
});

test("merge never drops or rewrites existing tags", () => {
  const existing = ["Maker's Mark", "американско/бърбън"];
  const { tags, added } = mergeTags(existing, ["maker's mark", "makers mark", "уиски"]);
  assert.deepEqual(tags.slice(0, 2), existing);
  assert.deepEqual(added, ["makers mark", "уиски"]);
});

test("parsers", () => {
  assert.equal(parseVolumeMl("Ром 1л. 40%"), 1000);
  assert.equal(parseVolumeMl("0,75 л"), 750);
  assert.equal(parseAgeYears("Dewar's 18 years 1L"), 18);
  assert.equal(parseAgeYears("Cordon Bleu 2023 Lunar"), null);
});
