/**
 * Regression test for the /competitors price-monitor stage split.
 *
 * Two bugs this guards against:
 *  1. "Над нас" pointed the WRONG way — it counted/filtered "we're dearer than
 *     the cheapest rival" (same as "Под нас") instead of "we're cheaper than
 *     every rival" (room to RAISE our price). Clicking it did nothing.
 *  2. The count shown on a tab must equal how many rows that tab's filter
 *     actually matches — counts and the row filter must use ONE predicate.
 *
 * Run: npx tsx scripts/test-competitor-stages.mjs
 */
import {
  classifyStage,
  matchesStage,
  aboveOpportunityScore,
} from "../src/lib/competitor-stage.ts";

let failures = 0;
function check(name, cond) {
  if (cond) {
    console.log(`✅ ${name}`);
  } else {
    console.error(`❌ ${name}`);
    failures++;
  }
}

// our, lowest competitor offer
const rows = [
  { name: "dearer-by-2 (под нас)", our: 10, lowest: 8 },
  { name: "even-exact", our: 10, lowest: 10 },
  { name: "even-within-half-cent", our: 8, lowest: 8.002 },
  { name: "cheaper-by-2 (над нас, room to raise)", our: 8, lowest: 10 },
  { name: "no-comparable-price", our: null, lowest: 9 },
];

// 1. Direction: a product we sell cheaper than everyone is "above" (Над нас).
check(
  "we-are-cheapest classifies as 'above' (Над нас = room to raise)",
  classifyStage(8, 10) === "above",
);
check(
  "we-are-dearer classifies as 'undercut' (Под нас)",
  classifyStage(10, 8) === "undercut",
);
check("equal prices classify as 'even'", classifyStage(10, 10) === "even");
check(
  "half-cent gap is rounding noise → 'even'",
  classifyStage(8, 8.002) === "even",
);
check("missing price → no stage (null)", classifyStage(null, 9) === null);

// 2. Count/filter agreement: for every stage, the number of rows the tab filter
//    matches equals the number classified into that stage. (No more "says 11,
//    shows 0".)
for (const stage of ["undercut", "even", "above"]) {
  const filtered = rows.filter((r) => matchesStage(stage, r.our, r.lowest)).length;
  const counted = rows.filter((r) => classifyStage(r.our, r.lowest) === stage).length;
  check(`stage "${stage}": filter count (${filtered}) === classified count (${counted})`, filtered === counted);
}

// 3. Stages are a clean partition of comparable rows (each comparable row lands
//    in exactly one of undercut/even/above).
const comparable = rows.filter((r) => classifyStage(r.our, r.lowest) !== null).length;
const sumBuckets = ["undercut", "even", "above"].reduce(
  (acc, s) => acc + rows.filter((r) => classifyStage(r.our, r.lowest) === s).length,
  0,
);
check(`partition: comparable rows (${comparable}) === Σ buckets (${sumBuckets})`, comparable === sumBuckets);

// 4. "all" matches everything, including rows with no comparable price.
check("stage 'all' matches every row", rows.every((r) => matchesStage("all", r.our, r.lowest)));

// 5. Opportunity score (the "Над нас" ranking): a combination of headroom and
//    match confidence — NOT pure confidence, NOT pure gap.
// A real 60%-below match beats a 100%-confident 1-cent gap (the reported bug).
check(
  "big gap @ good confidence outranks 1-cent gap @ 100%",
  aboveOpportunityScore(10, 16, 0.9) > aboveOpportunityScore(10, 10.01, 1.0),
);
// Confidence still matters: same gap, higher confidence wins.
check(
  "same gap → higher confidence scores higher",
  aboveOpportunityScore(10, 15, 0.95) > aboveOpportunityScore(10, 15, 0.6),
);
// Implausible gap (rival > 2× our price) is a likely mismatch → demoted to 0.
check(
  "implausible >2× gap scores 0 (sinks, not tops)",
  aboveOpportunityScore(10, 71, 0.93) === 0,
);
// Rows that aren't "above" (we're dearer or equal) score 0.
check("we're-dearer row scores 0", aboveOpportunityScore(10, 8, 1.0) === 0);
check("missing/zero price scores 0", aboveOpportunityScore(0, 10, 1.0) === 0);
// A near-zero 1-cent gap scores ~0 regardless of perfect confidence.
check(
  "1-cent gap @ 100% scores ~0",
  aboveOpportunityScore(10, 10.01, 1.0) < 0.005,
);

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll stage checks passed.");
