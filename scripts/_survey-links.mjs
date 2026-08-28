#!/usr/bin/env node
/**
 * Read-only survey of the LIVE shop's existing "linked products" state, so a
 * backfill knows what it would be touching. Groups products by vendor, then
 * samples the link count per product across brands that have siblings.
 *
 *   node scripts/_survey-links.mjs [samplePerBrand=3] [maxBrands=60]
 */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

for (const line of readFileSync(new URL("../.env", import.meta.url), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
}

const SAMPLE = Number(process.argv[2] ?? 3);
const MAX_BRANDS = Number(process.argv[3] ?? 60);
const BASE = process.env.CLOUDCART_API_BASE.replace(/\/+$/, "");
const KEY = process.env.CLOUDCART_API_KEY;
const H = { "X-CloudCart-ApiKey": KEY, Accept: "application/vnd.api+json" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

// Pull everything with a usable brand, group by CloudCart vendor id.
const rows = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await sb
    .from("products")
    .select("cloudcart_id, name, brand_name, cloudcart_raw")
    .not("cloudcart_id", "is", null)
    .not("brand_name", "is", null)
    .range(from, from + 999);
  if (error) {
    console.error(error);
    break;
  }
  rows.push(...(data ?? []));
  if (!data || data.length < 1000) break;
}

const byVendor = new Map();
for (const r of rows) {
  if ((r.brand_name ?? "").includes(",")) continue; // comma-list junk, never linked
  const v = r.cloudcart_raw?.vendor_id;
  if (v == null) continue;
  const key = String(v);
  if (!byVendor.has(key)) byVendor.set(key, { brand: r.brand_name, products: [] });
  byVendor.get(key).products.push({ id: Number(r.cloudcart_id), name: r.name });
}

const multi = [...byVendor.entries()]
  .filter(([, g]) => g.products.length >= 2)
  .sort((a, b) => b[1].products.length - a[1].products.length);

console.log(
  `${rows.length} products · ${byVendor.size} vendors · ${multi.length} vendors with ≥2 products`,
);
console.log(`sampling ${SAMPLE} products from each of the top ${Math.min(MAX_BRANDS, multi.length)} vendors…\n`);

const linkCount = async (id) => {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(`${BASE}/products/${id}/relationships/linked-products`, { headers: H });
    if (r.status === 429) {
      await sleep((Number(r.headers.get("retry-after") ?? "5") + 1) * 1000);
      continue;
    }
    if (!r.ok) return -1;
    const j = await r.json();
    return j?.meta?.page?.total ?? j?.data?.length ?? 0;
  }
  return -1;
};

let sampled = 0;
let withLinks = 0;
let full = 0; // products already at the 6 cap (hand-curated, likely)
const brandRows = [];

for (const [, g] of multi.slice(0, MAX_BRANDS)) {
  const picks = g.products.slice(0, SAMPLE);
  const counts = [];
  for (const p of picks) {
    const n = await linkCount(p.id);
    sampled++;
    if (n > 0) withLinks++;
    if (n >= 6) full++;
    counts.push(n);
    await sleep(200);
  }
  const any = counts.some((n) => n > 0);
  brandRows.push({ brand: g.brand.slice(0, 26), total: g.products.length, sampledCounts: counts.join(","), anyLinked: any });
}

console.table(brandRows);
console.log(
  `\nsampled ${sampled} products across ${brandRows.length} multi-product brands:` +
    `\n  with ≥1 link: ${withLinks} (${Math.round((withLinks / sampled) * 100)}%)` +
    `\n  already at 6: ${full}` +
    `\n  brands with ANY linked sample: ${brandRows.filter((b) => b.anyLinked).length} / ${brandRows.length}`,
);
