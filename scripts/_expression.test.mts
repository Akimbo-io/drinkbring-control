/**
 * Wrong-EXPRESSION rejection, pinned with the real URLs that caused the problem.
 *
 * A near-miss variant is the worst result the search can produce: it looks right
 * at a glance, passes the vision gate, and ships the wrong bottle. Ranking made
 * it likelier rather than less, because brands photograph their special editions
 * just as well as their core range — in the real Monkey Shoulder pool, Smokey
 * Monkey scored 0.75 and lost to the correct bottle only by luck.
 *
 * Every URL below is one the search actually returned today.
 *
 * The second half of the file matters more than the first: it pins the cases
 * that must NOT be rejected. Two attempts at this today were reverted for being
 * too strict — one left an obscure wine with no photo at all — so the
 * false-rejection cases are the real subject here.
 *
 * Run: npx tsx --test scripts/_expression.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { namesDifferentExpression } from "../src/lib/image-search";

const MONKEY = "Уиски Monkey Shoulder 700 ml 40%";

test("rejects Smokey Monkey for plain Monkey Shoulder", () => {
  for (const url of [
    "https://images.ctfassets.net/miw9xo325qds/6Ocrwn/smokey-monkey-bottle-min.png?w=1805",
    "https://alkoshop.pl/227-large_default/monkey-shoulder-smokey-monkey-batch-9-07l.webp",
    "https://finespiritscy.com/wp-content/uploads/2024/01/Monkey-Shoulder-Smokey-700ml-FSCY.jpg",
    "https://cdn.public.steam-time.de/images/org/MonkeyShoulder-SmokeyMonkey-700ml.jpg",
  ]) {
    assert.equal(namesDifferentExpression(MONKEY, url), true, `should reject: ${url}`);
  }
});

test("keeps the correct bottle, including the official brand packshot", () => {
  for (const url of [
    "https://images.ctfassets.net/miw9xo325qds/42soZ/NEW_Bottle_Image_Orange_Background.png?w=1200",
    "https://image.pngaaa.com/115/1028115-middle.png",
    "https://assets.superliquor.co.nz/thumbs/0015643.png",
    "https://ruouchuan.vn/cdn/shop/files/MonkeyShoulder2023_900x_400e2073.jpg",
  ]) {
    assert.equal(namesDifferentExpression(MONKEY, url), false, `should keep: ${url}`);
  }
});

test("when the product IS the special edition, its own photo is kept", () => {
  const smokey = "Уиски Monkey Shoulder Smokey Monkey 700ml 40%";
  assert.equal(
    namesDifferentExpression(smokey, "https://finespiritscy.com/Monkey-Shoulder-Smokey-700ml.jpg"),
    false,
    "the token is in the product name, so it is not a mismatch",
  );
});

test("colour words are NOT treated as expressions", () => {
  // "Black Label" is a real expression, but "red"/"white"/"rose" are how wine is
  // described, and rejecting on them would strip legitimate photos constantly.
  // Excluded on purpose: the vision gate stays the guard for those.
  const wine = "BIO BALTHAZAR GRENACHE NOIR 2017";
  assert.equal(
    namesDifferentExpression(wine, "https://example.com/wines/red/balthazar-rouge-2019.jpg"),
    false,
  );
});

test("a token in the HOST does not condemn the image", () => {
  // The picture is named by its path, not by whoever hosts it.
  assert.equal(
    namesDifferentExpression(MONKEY, "https://sherry-and-smokey-shop.com/img/monkey-shoulder.jpg"),
    false,
  );
});

test("substrings do not trigger a rejection", () => {
  // "reserve" must not fire on "reservoir", nor "xo" inside "Xoriguer".
  assert.equal(namesDifferentExpression(MONKEY, "https://a.com/reservoir/monkey-shoulder.jpg"), false);
  assert.equal(namesDifferentExpression(MONKEY, "https://a.com/xoriguer/monkey-shoulder.jpg"), false);
});
