/**
 * Convert data/products.jsonl into data/products.json (a plain array).
 *
 * Used by the catalog page when Supabase isn't wired yet — so the demo
 * still shows real drinkbring.com inventory.
 *
 * Usage:
 *   node scripts/snapshot-products.mjs
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const SRC = resolve(ROOT, "data/products.jsonl");
const DST = resolve(ROOT, "data/products.json");

if (!existsSync(SRC)) {
  console.error(`missing ${SRC}; run scrape-drinkbring.mjs first`);
  process.exit(1);
}

const seen = new Map();
for (const line of readFileSync(SRC, "utf-8").split("\n")) {
  if (!line.trim()) continue;
  try {
    const obj = JSON.parse(line);
    if (obj.url) seen.set(obj.url, obj);
  } catch {
    // skip
  }
}

const arr = [...seen.values()].sort((a, b) => {
  const an = (a.name ?? "").toLowerCase();
  const bn = (b.name ?? "").toLowerCase();
  return an.localeCompare(bn, "bg");
});

writeFileSync(DST, JSON.stringify(arr, null, 0) + "\n");
console.log(`wrote ${arr.length} products to ${DST}`);
