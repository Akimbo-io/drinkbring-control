#!/usr/bin/env node
/**
 * Regression test for parsePriceEur — guards the "6499.01 → 499.01" truncation
 * bug (Remy Martin Louis XIII showed €255 instead of €3322, 2026-06-13).
 *
 *   node scripts/test-price-parse.mjs
 */
import { parsePriceEur } from "./scrape/common.mjs";

const cases = [
  // [input, expected EUR]
  ["6499.01 лв.", 3322.89], // the bug: 4-digit price, no thousands separator
  ["3322.89€ / 6499.01 лв.", 3322.89],
  ["3322.89€", 3322.89],
  ["6 499,01 лв.", 3322.89], // separated form must still work
  ["1 234,56 €", 1234.56],
  ["20.99 лв.", 10.73],
  ["26,06 € /50,97 лв.", 26.06],
  ["€61.78 (120.82лв.)", 61.78],
  ["120 лв", 61.36],
  ["52,38€ (102.45 лв.)", 52.38],
  ["999.99 лв.", 511.29],
  ["", null],
  ["няма цена", null],
];

let failed = 0;
for (const [input, expected] of cases) {
  const got = parsePriceEur(input);
  const ok = expected === null ? got === null : Math.abs((got ?? -1) - expected) < 0.05;
  if (!ok) {
    failed++;
    console.error(`FAIL  ${JSON.stringify(input)} → ${got} (expected ${expected})`);
  }
}

if (failed) {
  console.error(`\n${failed}/${cases.length} failed`);
  process.exit(1);
}
console.log(`✓ all ${cases.length} price-parse cases pass`);
