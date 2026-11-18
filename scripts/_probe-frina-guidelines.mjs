#!/usr/bin/env node
/**
 * Ground-truth probes for the Frina competitor-agent guidelines (2026-08-03):
 *   1. category names + counts (which are wine, which champagne/sparkling)
 *   2. how many product names carry the "0.7/40" volume/ABV notation
 *   3. nokov's presence in the latest comparison window
 *   4. the competitor_shops roster
 *   5. CloudCart API: does a product/variant expose stock quantity?
 */
import { readFileSync } from "node:fs";

const env = Object.fromEntries(
  readFileSync(new URL("../.env", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
);
const URL_ = env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = env.SUPABASE_SERVICE_ROLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };

async function rest(path) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { headers: H });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.json();
}

console.log("── 1. categories ──");
const cats = await rest("product_category_counts?select=name,count&order=count.desc&limit=60");
for (const c of cats) console.log(`  ${String(c.count).padStart(4)}  ${c.name}`);

console.log("\n── 2. volume notation in our names ──");
let all = [];
for (let from = 0; ; from += 1000) {
  const page = await fetch(
    `${URL_}/rest/v1/products?select=id,name,category,availability&order=id.asc`,
    { headers: { ...H, Range: `${from}-${from + 999}` } },
  ).then((r) => r.json());
  all.push(...page);
  if (page.length < 1000) break;
}
const slashVol = all.filter((p) => /\d(?:[.,]\d{1,3})?\s*\/\s*\d{2}(?:[.,]\d)?(?:\s|$|[.,)])/.test(p.name));
const mlVol = all.filter((p) => /\d{2,4}\s*(?:ml|мл)/i.test(p.name) || /\d(?:[.,]\d{1,3})?\s*[lл]\b/i.test(p.name));
console.log(`  products total: ${all.length}`);
console.log(`  names with "X/YY" (volume/ABV) notation: ${slashVol.length}`);
console.log(`  names with ml/l notation: ${mlVol.length}`);
console.log(`  samples slash:`, slashVol.slice(0, 6).map((p) => p.name));

console.log("\n── 3. availability breakdown (our side) ──");
const availCount = {};
for (const p of all) availCount[p.availability ?? "null"] = (availCount[p.availability ?? "null"] ?? 0) + 1;
console.log(" ", availCount);

console.log("\n── 4. nokov in the comparison ──");
const nokovLatest = await rest("competitor_prices_latest?select=product_id,shop_id&shop_id=eq.nokov");
console.log(`  nokov rows in latest window: ${nokovLatest.length}`);

console.log("\n── 5. roster ──");
const shops = await rest("competitor_shops?select=id,name,domain,active&order=id");
for (const s of shops) console.log(`  ${s.active ? "✅" : "⛔"} ${s.id.padEnd(14)} ${s.name.padEnd(22)} ${s.domain}`);

console.log("\n── 6. wine/champagne rows currently in the comparison ──");
const catOf = new Map(all.map((p) => [p.id, p.category]));
const latest = await rest("competitor_prices_latest?select=product_id,shop_id");
const latestByCat = {};
for (const r of latest) {
  const c = catOf.get(r.product_id) ?? "?";
  latestByCat[c] = (latestByCat[c] ?? 0) + 1;
}
const wineish = Object.entries(latestByCat).filter(([c]) => /вино|шампанско|розе|просеко|пенлив/i.test(c));
console.log("  latest-window offers on wine-ish categories:", wineish);

console.log("\n── 7. CloudCart: stock quantity visibility ──");
const BASE = env.CLOUDCART_API_BASE?.replace(/\/+$/, "");
const CH = { "X-CloudCart-ApiKey": env.CLOUDCART_API_KEY, Accept: "application/vnd.api+json" };
const one = await fetch(`${BASE}/products?page%5Bsize%5D=1&page%5Bnumber%5D=1`, { headers: CH }).then((r) => r.json());
const attrs = one?.data?.[0]?.attributes ?? {};
console.log("  product attr keys:", Object.keys(attrs).filter((k) => /qty|quant|stock|avail/i.test(k)));
const pid = one?.data?.[0]?.id;
const withVar = await fetch(`${BASE}/products/${pid}?include=variant`, { headers: CH }).then((r) => r.json());
const v = (withVar?.included ?? []).find((x) => x.type === "variants")?.attributes ?? {};
console.log(`  sample product ${pid} "${attrs.name}" → variant quantity=${v.quantity} price=${v.price}`);
const vars = await fetch(`${BASE}/variants?page%5Bsize%5D=3&page%5Bnumber%5D=1`, { headers: CH }).then((r) => r.json());
console.log(`  /variants list endpoint: ${Array.isArray(vars?.data) ? `OK (${vars.data.length} rows, keys: ${Object.keys(vars.data[0]?.attributes ?? {}).slice(0, 8).join(",")})` : "NOT OK"}`);
