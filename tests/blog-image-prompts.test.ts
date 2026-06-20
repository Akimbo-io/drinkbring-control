import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildBlogHeroPrompt,
  buildBlogThumbnailPrompt,
} from "../src/lib/blog-image-prompts";

test("body prompt embeds the provided scene and forbids text", () => {
  const p = buildBlogHeroPrompt("X", "Коктейли", {
    scene: "rooftop pool bar at golden hour",
    hasRefs: false,
  });
  assert.match(p, /rooftop pool bar at golden hour/);
  assert.match(p, /no text/i);
});

test("body prompt with refs asks to feature the real bottles", () => {
  const p = buildBlogHeroPrompt("X", "Уиски", { scene: "a cozy bar", hasRefs: true });
  assert.match(p, /reference|exact bottles/i);
});

test("body prompt falls back to a cocktails scene when none supplied", () => {
  const p = buildBlogHeroPrompt("X", "Коктейли", {});
  assert.match(p, /cocktail/i);
});

test("cover prompt leaves the lower-left calm and allows people", () => {
  const p = buildBlogThumbnailPrompt("X", "Коктейли", { scene: "poolside party" });
  assert.match(p, /lower-left/i);
  assert.doesNotMatch(p, /no people/i);
  assert.match(p, /poolside party/);
});
