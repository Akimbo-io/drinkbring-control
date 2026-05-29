/**
 * Load data/products.jsonl into the Supabase `products` table.
 *
 * Required env (read from ../.env.local automatically):
 *   NEXT_PUBLIC_SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *
 * Uses upsert on `url` (the natural key from drinkbring.com), so it is safe
 * to run repeatedly: only changed rows are touched. New products on later
 * scrapes are inserted, missing rows are never deleted (would lose history
 * if a product goes off-sale).
 *
 * Usage:
 *   node scripts/ingest-products.mjs
 *   node scripts/ingest-products.mjs --batch 500    # tune batch size
 *   node scripts/ingest-products.mjs --dry-run      # parse + validate only
 */

import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const ENV_FILE = resolve(ROOT, ".env.local");
const JSONL = resolve(ROOT, "data/products.jsonl");

const args = process.argv.slice(2);
const BATCH = (() => {
  const i = args.indexOf("--batch");
  return i >= 0 ? Number(args[i + 1]) : 200;
})();
const DRY_RUN = args.includes("--dry-run");

function loadDotEnv(path) {
  if (!existsSync(path)) return;
  const text = readFileSync(path, "utf-8");
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

loadDotEnv(ENV_FILE);

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!DRY_RUN) {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    console.error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local",
    );
    process.exit(1);
  }
}

function loadRows() {
  if (!existsSync(JSONL)) {
    console.error(`No JSONL at ${JSONL}. Run scripts/scrape-drinkbring.mjs first.`);
    process.exit(1);
  }
  const rows = [];
  const seen = new Set();
  const text = readFileSync(JSONL, "utf-8");
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line);
      if (!obj.url || !obj.name) continue;
      if (seen.has(obj.url)) continue; // dedupe re-scraped rows; last write wins below
      seen.add(obj.url);
      rows.push(obj);
    } catch {
      // skip malformed
    }
  }
  return rows;
}

async function upsertBatch(rows) {
  const url =
    `${SUPABASE_URL}/rest/v1/products?on_conflict=url`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      apikey: SERVICE_KEY,
      authorization: `Bearer ${SERVICE_KEY}`,
      "content-type": "application/json",
      prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify(rows),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`upsert failed (${res.status}): ${text.slice(0, 400)}`);
  }
}

async function main() {
  const rows = loadRows();
  console.log(`loaded ${rows.length} rows from ${JSONL}`);
  if (DRY_RUN) {
    console.log("dry run - first row:");
    console.log(JSON.stringify(rows[0], null, 2));
    return;
  }
  let done = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const slice = rows.slice(i, i + BATCH);
    await upsertBatch(slice);
    done += slice.length;
    console.log(`upserted ${done}/${rows.length}`);
  }
  console.log("done.");
}

main().catch((err) => {
  console.error("fatal:", err.message);
  process.exit(1);
});
