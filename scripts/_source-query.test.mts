/**
 * The image-search query matters more than anything downstream, because ranking
 * can only choose among what the query returns.
 *
 * Measured on Monkey Shoulder: searching the raw shop name returned a pool whose
 * BEST candidate scored 0.205 (a soft Vietnamese retailer snap), while the
 * cleaned query returned the brand's own 1.7MB product photography at 0.866.
 * Same ranking code, same gate — four times the photograph, purely from asking a
 * better question.
 *
 * The risk being pinned here is the fallback: strip Cyrillic too eagerly and a
 * genuinely Bulgarian product loses its name and becomes unfindable.
 *
 * Run: npx tsx --test scripts/_source-query.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { sourceSearchQuery } from "../src/lib/image-search";

test("drops the Cyrillic category prefix when a Latin brand name survives", () => {
  const q = sourceSearchQuery("Уиски Monkey Shoulder 700 ml 40%", "Уиски");
  assert.ok(!/Уиски/.test(q), `category prefix steers the engine to Balkan listings: ${q}`);
  assert.ok(q.startsWith("Monkey Shoulder"), q);
});

test("drops volume and ABV, which match price lists rather than photographs", () => {
  const q = sourceSearchQuery("Уиски Monkey Shoulder 700 ml 40%", "Уиски");
  assert.ok(!/700|40|%|\bml\b/.test(q.replace(" bottle white background", "")), q);
});

test("handles the Cyrillic volume forms too (л, мл)", () => {
  const q = sourceSearchQuery("Просеко Le Contesse - Prosecco DOC Extra Dry 1.5л. 11%", "Просеко");
  assert.ok(!/1\.5|11|л\./.test(q.replace(" bottle white background", "")), q);
  assert.ok(q.includes("Le Contesse") && q.includes("Prosecco"), q);
});

test("a fully Bulgarian product KEEPS its name", () => {
  // The failure mode to avoid: stripping Cyrillic unconditionally would leave
  // "bottle white background" and match every bottle on the internet.
  const q = sourceSearchQuery("Каменица светло пиво 500 мл 4.4%", "Бира");
  assert.ok(q.includes("Каменица"), `a Bulgarian brand must stay searchable: ${q}`);
  assert.ok(!/500|4\.4|мл/.test(q), q);
});

test("a lone Latin token is not mistaken for a brand name", () => {
  // "DOC", "BIO", "IPA" and friends are descriptors. If the real name is
  // Cyrillic, one stray Latin word must not hijack the whole query.
  const q = sourceSearchQuery("Ракия Бургас DOC 700 мл", "Ракия");
  assert.ok(q.includes("Бургас"), `should keep the Cyrillic name, got: ${q}`);
});

test("category picks the right noun", () => {
  assert.ok(sourceSearchQuery("Chateau Musar 2015", "Вино").includes("wine bottle"));
  assert.ok(sourceSearchQuery("Каменица", "Бира").includes("beer bottle"));
  assert.ok(sourceSearchQuery("Monkey Shoulder", "Уиски").includes("bottle white background"));
});
