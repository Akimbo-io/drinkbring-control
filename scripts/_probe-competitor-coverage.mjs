#!/usr/bin/env node
/** Read-only coverage probe: shops, latest-day data per shop, raw vs matched. */
import process from "node:process";

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const H = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, Prefer: "count=exact" };

async function sb(path) {
  const r = await fetch(`${SB_URL}/rest/v1${path}`, { headers: H });
  const count = r.headers.get("content-range");
  const body = r.ok ? await r.json() : await r.text();
  return { ok: r.ok, count, body };
}
async function count(path) {
  const r = await fetch(`${SB_URL}/rest/v1${path}`, { headers: { ...H, Range: "0-0" } });
  const cr = r.headers.get("content-range") || "";
  return cr.split("/")[1] ?? "?";
}

// 1. All shops
const shops = await sb("/competitor_shops?select=id,name,domain,active&order=name");
console.log("=== competitor_shops ===");
for (const s of shops.body) console.log(`  ${s.id.padEnd(16)} active=${s.active} ${s.name} (${s.domain})`);
console.log(`  TOTAL shops: ${shops.body.length}`);

// 2. Latest scrape date in competitor_prices
const latest = await sb("/competitor_prices?select=scrape_date&order=scrape_date.desc&limit=1");
const latestDate = latest.body?.[0]?.scrape_date;
console.log(`\n=== latest scrape_date in competitor_prices: ${latestDate} ===`);

// 3. Per shop: raw rows total, matched-prices on latest date
console.log("\n=== per-shop coverage ===");
for (const s of shops.body) {
  const rawTotal = await count(`/competitor_products_raw?shop_id=eq.${s.id}&select=id`);
  const rawMatched = await count(`/competitor_products_raw?shop_id=eq.${s.id}&matched_product_id=not.is.null&select=id`);
  const pricesLatest = latestDate
    ? await count(`/competitor_prices?shop_id=eq.${s.id}&scrape_date=eq.${latestDate}&select=product_id`)
    : "0";
  console.log(`  ${s.id.padEnd(16)} raw=${String(rawTotal).padStart(5)}  matched=${String(rawMatched).padStart(5)}  pricesOnLatest=${String(pricesLatest).padStart(5)}`);
}

// 4. Totals
console.log("\n=== totals ===");
console.log(`  competitor_products_raw : ${await count("/competitor_products_raw?select=id")}`);
console.log(`  competitor_prices       : ${await count("/competitor_prices?select=product_id")}`);
console.log(`  products (our catalog)  : ${await count("/products?select=id")}`);

// 5. Match confidence distribution on latest-day prices
if (latestDate) {
  const conf = await sb(`/competitor_prices?select=match_confidence&scrape_date=eq.${latestDate}&limit=5000`);
  const vals = (conf.body || []).map((r) => r.match_confidence).filter((v) => v != null);
  const buckets = { "<0.5": 0, "0.5-0.7": 0, "0.7-0.85": 0, "0.85-1": 0 };
  for (const v of vals) {
    if (v < 0.5) buckets["<0.5"]++;
    else if (v < 0.7) buckets["0.5-0.7"]++;
    else if (v < 0.85) buckets["0.7-0.85"]++;
    else buckets["0.85-1"]++;
  }
  console.log(`\n=== match_confidence on latest day (${vals.length} rows) ===`);
  console.log("  ", JSON.stringify(buckets));
}
