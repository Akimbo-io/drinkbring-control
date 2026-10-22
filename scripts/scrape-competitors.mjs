#!/usr/bin/env node
/**
 * Run all enabled competitor scrapers, write to competitor_products_raw.
 *
 *   node --env-file=.env scripts/scrape-competitors.mjs              # all shops
 *   node --env-file=.env scripts/scrape-competitors.mjs --shop partydrinks
 *
 * After this, run scripts/match-competitors.mjs to populate competitor_prices.
 */
import process from "node:process";
import { chunked, envOrDie, log } from "./scrape/common.mjs";

// All adapters. Add more here as you write them.
import * as partydrinks from "./scrape/partydrinks.mjs";
import * as drinkstrade from "./scrape/drinkstrade.mjs";
import * as sidshop from "./scrape/sid-shop.mjs";
import * as whiskeybrands from "./scrape/whiskeybrands.mjs";
import * as whiskystore from "./scrape/whiskystore.mjs";
import * as meik98 from "./scrape/meik98.mjs";
import * as didico from "./scrape/didico.mjs";
// nokov ("Ноков и Син"): retired 2026-08-03 (db/053), back 2026-10-22 (db/058)
// with retail single-bottle pricing (never the carton rate). Mirrors cron-orchestrator.ts.
import * as nokov from "./scrape/nokov.mjs";
import * as avanti from "./scrape/avanti.mjs";

const ADAPTERS = [partydrinks, drinkstrade, sidshop, whiskeybrands, whiskystore, meik98, didico, nokov, avanti];

const argv = (() => {
  const a = process.argv.slice(2);
  const get = (flag) => {
    const i = a.indexOf(flag);
    return i >= 0 ? a[i + 1] : null;
  };
  return {
    shop: get("--shop"),
    maxPerShop: get("--max") ? Number(get("--max")) : Infinity,
  };
})();

const SB_URL = envOrDie("NEXT_PUBLIC_SUPABASE_URL");
// Prefer the service-role key: db/045 revokes competitor_products_raw_upsert from
// anon. Falls back to anon pre-045 / locally.
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || envOrDie("NEXT_PUBLIC_SUPABASE_ANON_KEY");

const SB_HEADERS = {
  apikey: SB_KEY,
  Authorization: `Bearer ${SB_KEY}`,
  "Content-Type": "application/json",
};

async function upsertBatch(rows) {
  // Dedupe by the (shop_id, url) conflict key: a single page can list the same
  // product twice, and Postgres ON CONFLICT cannot update one row twice in the
  // same command. Keep the last occurrence.
  const byKey = new Map();
  for (const r of rows) byKey.set(`${r.shop_id}\u0000${r.url}`, r);
  rows = [...byKey.values()];

  const res = await fetch(`${SB_URL}/rest/v1/rpc/competitor_products_raw_upsert`, {
    method: "POST",
    headers: SB_HEADERS,
    body: JSON.stringify({ p_rows: rows }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Supabase RPC ${res.status}: ${text.slice(0, 300)}`);
  }
  const body = await res.text();
  return Number(body) || rows.length;
}

async function runAdapter(adapter) {
  log(`▶ ${adapter.id} (${adapter.domain})`);
  const buffer = [];
  let total = 0;
  let upserted = 0;

  for await (const row of adapter.listProducts()) {
    buffer.push(row);
    total += 1;
    if (total >= argv.maxPerShop) break;
    if (buffer.length >= 100) {
      upserted += await upsertBatch(buffer.splice(0));
    }
  }
  if (buffer.length > 0) {
    upserted += await upsertBatch(buffer);
  }
  log(`  ✓ ${adapter.id}: ${total} scraped, ${upserted} upserted`);
  return { id: adapter.id, total, upserted };
}

async function main() {
  const adapters = argv.shop
    ? ADAPTERS.filter((a) => a.id === argv.shop)
    : ADAPTERS;
  if (adapters.length === 0) {
    console.error(`✗ no adapter matches --shop ${argv.shop}`);
    process.exit(1);
  }

  log(`▶ scraping ${adapters.length} shop(s)`);
  const results = [];
  for (const a of adapters) {
    try {
      results.push(await runAdapter(a));
    } catch (e) {
      log(`✗ ${a.id} failed: ${e.message}`);
      results.push({ id: a.id, total: 0, upserted: 0, error: e.message });
    }
  }

  console.log("");
  console.log("✅ done");
  for (const r of results) {
    const status = r.error ? `✗ ${r.error}` : `${r.upserted} upserted (${r.total} scraped)`;
    console.log(`   ${r.id.padEnd(16)} ${status}`);
  }
}

main().catch((e) => {
  console.error("");
  console.error("✗", e.message);
  process.exit(1);
});
