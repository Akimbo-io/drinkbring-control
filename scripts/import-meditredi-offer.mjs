#!/usr/bin/env node
/**
 * Import the Меди Треди (VM Club) monthly offer into the competitor pipeline.
 *
 *   1. python scripts/parse-meditredi-offer.py "оферта.pdf" .out/meditredi.json
 *   2. node scripts/import-meditredi-offer.mjs .out/meditredi.json [--dry]
 *
 * Writes competitor_products_raw (shop "meditredi", stable pseudo-URLs so the
 * next month's import updates the same rows), then matches against our catalog
 * with the SAME matcher + relaxed-token opts the nightly cron now uses for this
 * shop, and records today's competitor_prices. The nightly cron re-stamps the
 * matches daily, so the offer stays in the 7-day window until the next import.
 * "Очаква се" rows import with in_stock=false → excluded from display.
 */
import { readFileSync } from "node:fs";
import { buildIndex, findMatches } from "../src/lib/scrape/matcher.mjs";

const DRY = process.argv.includes("--dry");
const FILE = process.argv.slice(2).find((a) => a !== "--dry");
if (!FILE) {
  console.error("usage: node scripts/import-meditredi-offer.mjs <parsed.json> [--dry]");
  process.exit(1);
}

const SHOP = "meditredi";
const env = Object.fromEntries(
  readFileSync(new URL("../.env", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
);
const SB = env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };

async function rpc(name, body) {
  const res = await fetch(`${SB}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: H,
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${name}: ${res.status} ${await res.text()}`);
  return Number(await res.text()) || 0;
}

const offer = JSON.parse(readFileSync(FILE, "utf8"));
console.log(`offer rows: ${offer.length} (${offer.filter((r) => r.in_stock).length} налични)`);

// Hand-audited resolutions for BASE-EXPRESSION brand lines the fuzzy matcher
// cannot decide from text ("Белуга" IS Beluga Noble — catalog knowledge).
// Keyed "lowercase name|volume_ml". Stamped into matched_product_id on the raw
// row so the nightly cron trusts them instead of re-guessing (checked live
// 2026-08-03: 2643 = Noble 700ml, 933/1567 = London Dry 700ml/1L).
const OVERRIDES = new Map([
  ["белуга|700", 2643],
  ["гордънс|700", 933],
  ["гордънс|1000", 1567],
]);
const overrideFor = (r) =>
  OVERRIDES.get(`${r.name.toLowerCase().replace(/\s+/g, " ").trim()}|${r.volume_ml}`) ?? null;

// Stable per-bottle pseudo-URL = the (shop_id, url) upsert key across months.
const slug = (r) =>
  `https://vmclub.bg/offer/${r.name.toLowerCase().replace(/[^a-zа-я0-9]+/gi, "-").replace(/^-+|-+$/g, "")}-${r.volume_ml}`;

const rawRows = offer.map((r) => ({
  shop_id: SHOP,
  url: slug(r),
  name: r.name,
  price: String(r.price),
  currency: "EUR",
  volume_ml: String(r.volume_ml),
  abv: String(r.abv),
  brand: "",
  category: "",
  image: "",
  raw: { source: "monthly-offer" },
  in_stock: r.in_stock ? "true" : "false",
}));

// ── match against the catalog (same flow as the cron's stageMatch) ──
const products = [];
for (let from = 0; ; from += 1000) {
  const page = await fetch(`${SB}/rest/v1/products?select=id,name&order=id.asc`, {
    headers: { ...H, Range: `${from}-${from + 999}` },
  }).then((r) => r.json());
  products.push(...page);
  if (page.length < 1000) break;
}
const index = buildIndex(products);
const byId = new Map(products.map((p) => [p.id, p]));

const priceRows = [];
const matchedLog = [];
let unmatched = 0;
for (const r of offer) {
  const override = overrideFor(r);
  const candidates = override
    ? [{ productId: override, confidence: 1 }]
    : findMatches(r.name, r.volume_ml, products, index, {
        minTokens: 1,
        minDistinctive: 1,
        strictColor: true,
      });
  if (candidates.length === 0) {
    unmatched += 1;
    continue;
  }
  const top = candidates[0];
  matchedLog.push(
    `  ${r.name} ${r.volume_ml}ml €${r.price}${r.in_stock ? "" : " (очаква се)"}\n    → [${top.productId}] ${byId.get(top.productId)?.name} (${Math.round(top.confidence * 100)}%)`,
  );
  priceRows.push({
    product_id: String(top.productId),
    shop_id: SHOP,
    scrape_date: "", // today (the RPC coalesces blank → current_date)
    price: String(r.price),
    currency: "EUR",
    url: slug(r),
    match_confidence: String(top.confidence),
    raw_name: r.name,
    raw_volume_ml: String(r.volume_ml),
    in_stock: r.in_stock ? "true" : "false",
  });
}

// Same (product, shop) dedupe as the cron: in-stock beats OOS, then cheapest.
const byPair = new Map();
for (const row of priceRows) {
  const key = row.product_id;
  const ex = byPair.get(key);
  if (!ex) { byPair.set(key, row); continue; }
  const rowIn = row.in_stock !== "false";
  const exIn = ex.in_stock !== "false";
  if (rowIn !== exIn) { if (rowIn) byPair.set(key, row); continue; }
  if (Number(row.price) < Number(ex.price)) byPair.set(key, row);
}
const deduped = [...byPair.values()];

console.log(`matched: ${priceRows.length}/${offer.length} (${deduped.length} unique products, ${unmatched} без съвпадение)`);
console.log(matchedLog.slice(0, 15).join("\n"));
if (matchedLog.length > 15) console.log(`  … и още ${matchedLog.length - 15}`);

if (DRY) {
  console.log("\n--dry: nothing written");
  process.exit(0);
}

let up = 0;
for (let i = 0; i < rawRows.length; i += 200) {
  up += await rpc("competitor_products_raw_upsert", { p_rows: rawRows.slice(i, i + 200) });
}
console.log(`✅ competitor_products_raw upserted: ${up}`);

// Stamp the hand-audited overrides so the nightly cron reuses them (the raw
// upsert RPC has no matched_product_id column; PATCH directly, service role).
for (const r of offer) {
  const override = overrideFor(r);
  if (override == null) continue;
  const res = await fetch(
    `${SB}/rest/v1/competitor_products_raw?shop_id=eq.${SHOP}&url=eq.${encodeURIComponent(slug(r))}`,
    { method: "PATCH", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify({ matched_product_id: override }) },
  );
  if (!res.ok) throw new Error(`override stamp: ${res.status} ${await res.text()}`);
  console.log(`  📌 ${r.name} ${r.volume_ml}ml → [${override}] (ръчно, запечатано)`);
}

let rec = 0;
for (let i = 0; i < deduped.length; i += 200) {
  rec += await rpc("competitor_prices_record", { p_rows: deduped.slice(i, i + 200) });
}
console.log(`✅ competitor_prices recorded (днес): ${rec}`);
