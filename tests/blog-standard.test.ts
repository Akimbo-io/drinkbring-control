import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSystemPrompt } from "../src/lib/blog-standard";

test("system prompt advertises both scene fields in the JSON contract", () => {
  const p = buildSystemPrompt("recipe");
  assert.match(p, /"thumbnail_scene"/);
  assert.match(p, /"body_scene"/);
});

test("system prompt tells the model to write scenes in English with no on-image text", () => {
  const p = buildSystemPrompt("guide");
  assert.match(p, /English|английски/i);
  assert.match(p, /без текст|no on-image text|no text/i);
});
