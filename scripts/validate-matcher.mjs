// One-shot validation: run the NEW matcher over all raw rows and measure
// match count + price-ratio outliers vs the current DB state (769 pairs,
// 46 outliers with ratio >2 or <0.5).
import { readFileSync } from "node:fs";
import { buildIndex, findMatches } from "../src/lib/scrape/matcher.mjs";

const env = Object.fromEntries(
  readFileSync(".env", "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
const SB = env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

async function rest(path) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const res = await fetch(`${SB}/rest/v1/${path}&limit=1000&offset=${from}`, {
      headers: { apikey: KEY, authorization: `Bearer ${KEY}` },
    });
    if (!res.ok) throw new Error(`${res.status} on ${path}`);
    const rows = await res.json();
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

const products = await rest("products?select=id,name,price&order=id");
const raw = await rest(
  "competitor_products_raw?select=id,shop_id,url,name,price,currency,volume_ml&order=id",
);
console.log(`products: ${products.length}, raw rows: ${raw.length}`);

const index = buildIndex(products);
const priceById = new Map(products.map((p) => [p.id, p.price == null ? null : Number(p.price)]));

const byPair = new Map(); // product|shop → {price EUR, conf, rawName}
let matched = 0;
for (const r of raw) {
  const candidates = findMatches(r.name, r.volume_ml, products, index);
  if (candidates.length === 0) continue;
  matched += 1;
  const top = candidates[0];
  const eur =
    r.price == null
      ? null
      : r.currency === "EUR"
        ? Number(r.price)
        : Math.round((Number(r.price) / 1.95583) * 100) / 100;
  const key = `${top.productId}|${r.shop_id}`;
  const existing = byPair.get(key);
  if (!existing || (eur ?? Infinity) < (existing.eur ?? Infinity)) {
    byPair.set(key, { productId: top.productId, shop: r.shop_id, eur, conf: top.confidence, rawName: r.name });
  }
}

let pairs = 0, outHigh = 0, outLow = 0, plausible = 0, undercut = 0;
const outliers = [];
for (const v of byPair.values()) {
  const our = priceById.get(v.productId);
  if (v.eur == null || our == null || our <= 0) continue;
  pairs += 1;
  const ratio = v.eur / our;
  if (ratio > 2) { outHigh += 1; outliers.push({ ...v, our, ratio }); }
  else if (ratio < 0.5) { outLow += 1; outliers.push({ ...v, our, ratio }); }
  else plausible += 1;
  if (v.eur < our) undercut += 1;
}

console.log(`\nNEW MATCHER: raw matched ${matched}, priced pairs ${pairs}`);
console.log(`plausible (0.5–2x): ${plausible} (${Math.round((plausible / pairs) * 100)}%)`);
console.log(`outliers: ${outHigh} high + ${outLow} low = ${outHigh + outLow}`);
console.log(`undercut us: ${undercut}`);
console.log(`\nworst remaining outliers:`);
outliers.sort((a, b) => Math.max(b.ratio, 1 / b.ratio) - Math.max(a.ratio, 1 / a.ratio));
for (const o of outliers.slice(0, 12)) {
  const ours = products.find((p) => p.id === o.productId)?.name ?? "?";
  console.log(
    `  ${o.ratio.toFixed(2)}x conf=${o.conf} [${o.shop}]\n    ours:   ${ours.slice(0, 70)}\n    theirs: ${o.rawName.slice(0, 70)}`,
  );
}
