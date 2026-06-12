#!/usr/bin/env node
/**
 * One-off verification: recompute market avg/min/max + 7d/30d movement the
 * same way src/lib/competitors.ts does, straight from PostgREST, and print
 * a sample so the numbers can be eyeballed against the live shops.
 *
 *   node scripts/verify-market-stats.mjs
 */
import { readFileSync } from "node:fs";

const env = Object.fromEntries(
  readFileSync(new URL("../.env", import.meta.url), "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
);
const URL_ = env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };

async function rest(path) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { headers: H });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.json();
}

function shiftDate(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function lowestAsOf(rows, target) {
  const byShop = new Map();
  for (const r of rows) {
    if (r.scrape_date > target) continue;
    const prev = byShop.get(r.shop_id);
    if (!prev || r.scrape_date >= prev.date)
      byShop.set(r.shop_id, { date: r.scrape_date, price: r.price });
  }
  let min = null;
  for (const v of byShop.values())
    if (v.price != null && (min == null || v.price < min)) min = v.price;
  return min;
}

const latest = await rest(
  "competitor_prices_latest?select=product_id,shop_id,price,scrape_date&order=product_id",
);
const anchor = latest.reduce((m, r) => (r.scrape_date > m ? r.scrape_date : m), "");
console.log(`Anchor (newest scrape date): ${anchor}`);
console.log(`Latest rows: ${latest.length}`);

// full history (paginated)
let history = [];
for (let from = 0; ; from += 1000) {
  const page = await fetch(
    `${URL_}/rest/v1/competitor_prices?select=product_id,shop_id,scrape_date,price&scrape_date=gte.${shiftDate(anchor, 31)}&order=scrape_date.asc`,
    { headers: { ...H, Range: `${from}-${from + 999}` } },
  ).then((r) => r.json());
  history.push(...page);
  if (page.length < 1000) break;
}
console.log(`History rows (31d window): ${history.length}`);

const byProduct = new Map();
for (const h of history) {
  (byProduct.get(h.product_id) ?? byProduct.set(h.product_id, []).get(h.product_id)).push(h);
}
const latestByProduct = new Map();
for (const r of latest) {
  (latestByProduct.get(r.product_id) ??
    latestByProduct.set(r.product_id, []).get(r.product_id)).push(r);
}

let with7d = 0, with30d = 0, moved7d = 0;
const samples = [];
for (const [pid, comps] of latestByProduct) {
  const prices = comps.map((c) => c.price).filter((v) => v != null);
  if (!prices.length) continue;
  const low = Math.min(...prices);
  const avg = prices.reduce((a, b) => a + b, 0) / prices.length;
  const max = Math.max(...prices);
  const hist = byProduct.get(pid) ?? [];
  const f7 = lowestAsOf(hist, shiftDate(anchor, 7));
  const f30 = lowestAsOf(hist, shiftDate(anchor, 30));
  if (f7 != null) { with7d++; if (Math.abs(low - f7) > 0.005) moved7d++; }
  if (f30 != null) with30d++;
  if (samples.length < 8 && f7 != null && Math.abs(low - f7) > 0.005) {
    samples.push({ pid, low, avg: +avg.toFixed(2), max, f7, d7: +(low - f7).toFixed(2) });
  }
}
console.log(`Products with 7d baseline: ${with7d} | moved in 7d: ${moved7d}`);
console.log(`Products with 30d baseline: ${with30d} (expected 0 — history starts 2026-05-30)`);
console.log("Sample movers (7d):");
console.table(samples);
