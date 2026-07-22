/**
 * Ranking fixture for the source-photo search.
 *
 * WHY THIS FILE EXISTS. The search used to return the FIRST candidate the
 * relevance gate approved, which is not the same as the best one. Fixing that by
 * eye cost a whole session and produced two regressions, because every attempt
 * was validated on one bottle: rank harder and a sharp photo of the WRONG
 * expression won; tighten the gate and an obscure wine lost its only source;
 * loosen it again and a Bing proxy upscale won. Each of those was invisible from
 * the product I happened to be looking at.
 *
 * These are REAL measurements of the candidates DuckDuckGo returned for one
 * query, with the verdicts established by looking at every one of them. Scoring
 * only needs (bytes, width, height), so the fixture is three numbers per row and
 * the test runs offline, instantly, for free. Any future change to photoScore is
 * checked against the whole set at once instead of against whichever product is
 * on screen.
 *
 * Run: npx tsx --test scripts/_photo-score.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { photoScore } from "../src/lib/image-search";

type Cand = { name: string; bytes: number; w: number; h: number; note: string };

/** Query: "Monkey Shoulder blended malt scotch whisky 700ml bottle white background" */
const GOOD: Cand[] = [
  { name: "pngaaa", bytes: 431171, w: 900, h: 781, note: "the one a human picks: clear glass, cork, full label" },
  { name: "superliquor", bytes: 335700, w: 800, h: 800, note: "clean studio shot" },
  { name: "saigon", bytes: 262817, w: 1024, h: 1024, note: "usable, smaller subject in frame" },
];

/** Right product, but the photograph is poor — these are what we must stop picking. */
const POOR: Cand[] = [
  { name: "ruouchuan", bytes: 110708, w: 900, h: 900, note: "what the pipeline actually chose: soft, hazy" },
  { name: "bing-proxy", bytes: 66727, w: 940, h: 1254, note: "proxy upscale, nominal size is a lie" },
  { name: "metcash", bytes: 105119, w: 1500, h: 1500, note: "1500px claimed, 0.047 B/px carried" },
  { name: "pinterest", bytes: 119639, w: 1500, h: 1500, note: "ditto" },
  { name: "bigcommerce", bytes: 100930, w: 873, h: 1200, note: "low detail" },
  { name: "nicks", bytes: 164988, w: 1200, h: 1500, note: "low detail" },
];

const score = (c: Cand) => photoScore(c.bytes, c.w, c.h);

test("every good photo outranks every poor one", () => {
  const worstGood = Math.min(...GOOD.map(score));
  const bestPoor = Math.max(...POOR.map(score));
  const worst = GOOD.find((c) => score(c) === worstGood)!;
  const best = POOR.find((c) => score(c) === bestPoor)!;
  assert.ok(
    worstGood > bestPoor,
    `"${worst.name}" (${worstGood.toFixed(3)}) must outrank "${best.name}" (${bestPoor.toFixed(3)})`,
  );
});

test("the human's pick ranks first overall", () => {
  const all = [...GOOD, ...POOR].sort((a, b) => score(b) - score(a));
  assert.equal(all[0].name, "pngaaa", `ranked ${all.map((c) => c.name).join(" > ")}`);
});

test("nominal size cannot buy rank without the bytes to back it", () => {
  // The whole proxy-upscale failure in one assertion: a 1500x1500 file carrying
  // 0.047 B/px must lose to an 800x800 one carrying 0.52. Rank on real detail,
  // never on the dimensions a CDN is willing to claim.
  const claimed = POOR.find((c) => c.name === "metcash")!;
  const honest = GOOD.find((c) => c.name === "superliquor")!;
  assert.ok(
    score(honest) > score(claimed),
    `800px honest (${score(honest).toFixed(3)}) should beat 1500px claimed (${score(claimed).toFixed(3)})`,
  );
});

test("a genuinely large, genuinely detailed photo is not penalised", () => {
  // Guard against overfitting to this fixture: the scorer must not have learned
  // "big = bad" from the upscales above. A real 1500px photo with real bytes is
  // the ideal source and has to score at the top of the range.
  assert.ok(photoScore(1_400_000, 1500, 1500) >= 0.95, "a true high-res original should score near 1");
});
