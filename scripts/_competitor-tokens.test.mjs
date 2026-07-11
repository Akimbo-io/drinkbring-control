import { test } from "node:test";
import assert from "node:assert/strict";
import { normTokens, stem, distinctiveTokens } from "../src/lib/competitor-tokens.mjs";

test("normTokens lowercases, strips apostrophes, splits on non-alphanumerics", () => {
  assert.deepEqual(normTokens("Gordon's Gin 0,7л"), ["gordons", "gin", "0", "7л"]);
});

test("stem folds a trailing s only for tokens of length >= 4", () => {
  assert.equal(stem("gordons"), "gordon");
  assert.equal(stem("gin"), "gin");
});

test("distinctiveTokens keeps brand words, drops numbers, volumes and stopwords", () => {
  assert.deepEqual(
    distinctiveTokens("Macallan 12 Double Cask 0,7л уиски"),
    ["macallan", "double", "cask"],
  );
});
