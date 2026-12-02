// npx tsx --test scripts/_cron-budget.test.mts
// When must the nightly competitor scrape stop? Pure checks, no network.
//
// Before: the scrape always got a fixed 200 s, counted from the moment the
// catalog step ended. That only fits the 300 s limit while the catalog step
// takes about 50 s. On 12 and 13 Nov 2026 the catalog step took 111 s and
// 123 s, the run was killed during the scrape, and the match step (the one that
// writes competitor prices) never ran: no prices since 9 Nov, and the run was
// still recorded as "ok" with only its first step.
import test from "node:test";
import assert from "node:assert/strict";
import {
  MATCH_RESERVE_MS,
  RUN_LIMIT_MS,
  SCRAPE_BUDGET_MS,
  scrapeDeadline,
} from "../src/lib/cron-budget";

const START = 1_000_000;
const s = (seconds: number) => seconds * 1000;

test("a normal night keeps the full 200 s scrape", () => {
  // Catalog step took 50 s (18 of 18 nights before the pause: 48-54 s).
  const now = START + s(50);
  assert.equal(scrapeDeadline(START, now), now + SCRAPE_BUDGET_MS);
});

test("a slow catalog step shortens the scrape instead of losing the match", () => {
  // 13 Nov 2026: catalog step took 123 s. A fixed 200 s wall ends at 323 s,
  // past the 300 s kill. The scrape must stop early enough for the match.
  const now = START + s(123);
  const deadline = scrapeDeadline(START, now);
  assert.ok(deadline < now + SCRAPE_BUDGET_MS, "scrape must be shortened");
  assert.equal(deadline, START + RUN_LIMIT_MS - MATCH_RESERVE_MS);
  assert.ok(deadline - now >= s(100), "still leaves a useful scrape (over 100 s)");
});

test("a fast catalog step never stretches the scrape past its own cap", () => {
  const now = START + s(20);
  assert.equal(scrapeDeadline(START, now), now + SCRAPE_BUDGET_MS);
});

test("a catalog step that ate the whole run leaves no scrape time, but the match still fits", () => {
  const now = START + s(280);
  const deadline = scrapeDeadline(START, now);
  assert.ok(deadline <= now, "deadline already passed: every shop is cut at once");
});

test("whatever the catalog step took, the match reserve fits before the kill", () => {
  for (const catalogSeconds of [0, 30, 50, 90, 123, 200, 249, 250, 299, 400]) {
    const deadline = scrapeDeadline(START, START + s(catalogSeconds));
    assert.ok(
      deadline + MATCH_RESERVE_MS <= START + RUN_LIMIT_MS,
      `catalog ${catalogSeconds}s: scrape would end too late for the match`,
    );
  }
});
