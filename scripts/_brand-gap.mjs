#!/usr/bin/env node
/**
 * READ-ONLY brand-gap analysis. Finds the most frequent Cyrillic brand tokens
 * among UNMATCHED avanti/nokov rows that are NOT yet in BRAND_ALIASES — the
 * candidates whose alias would unlock the most matches. No DB writes.
 *
 *   node --env-file=.env scripts/_brand-gap.mjs
 */
import process from "node:process";
import { BRAND_ALIASES } from "./scrape/brand-aliases.mjs";

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const K = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const H = { apikey: K, Authorization: `Bearer ${K}` };

async function pageAll(path) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const r = await fetch(`${SB_URL}/rest/v1${path}&limit=1000&offset=${from}`, { headers: H });
    const d = await r.json();
    if (!Array.isArray(d) || d.length === 0) break;
    out.push(...d);
    if (d.length < 1000) break;
  }
  return out;
}

// Category / descriptor words that are NOT brands (skip when finding the lead).
const SKIP = new Set([
  "уиски","водка","джин","ром","ракия","коняк","бренди","ликьор","ликьорче",
  "вино","шампанско","текила","мескал","вермут","мастика","бърбън","бърбон",
  "напитка","напитки","малцово","сингъл","малц","бленд","блендед","анасонова",
  "японско","ирландско","американско","канадско","шотландско","уиски","узо",
  "пенливо","червено","бяло","розе","десертно","сухо","газирана","бира","бирен",
  "whiskey","whisky","vodka","gin","rum","tequila","cognac","brandy","wine","liqueur",
]);

const isCyrillic = (w) => /[Ѐ-ӿ]/.test(w);
const clean = (w) => w.toLowerCase().replace(/^['"„“”().,!?:;»«]+|['"„“”().,!?:;»«]+$/g, "");

/** First significant Cyrillic token (the brand position) not in SKIP/aliases. */
function leadBrand(name) {
  // Only consider the Cyrillic side (before any "/ LATIN" half).
  const cyr = name.split("/")[0];
  for (const raw of cyr.split(/[\s\\\-]+/)) {
    const w = clean(raw);
    if (w.length < 3) continue;
    if (!isCyrillic(w)) continue;
    if (SKIP.has(w)) continue;
    if (/^\d+/.test(w)) continue;
    return w; // first brand-position cyrillic word
  }
  return null;
}

const rows = await pageAll(
  "/competitor_products_raw?select=shop_id,name&shop_id=in.(avanti,nokov)&matched_product_id=is.null",
);
console.log(`Unmatched avanti+nokov rows: ${rows.length}\n`);

const freq = new Map(); // token -> { n, examples:[], shops:Set }
for (const r of rows) {
  const t = leadBrand(r.name);
  if (!t) continue;
  if (BRAND_ALIASES.has(t)) continue; // already aliased
  let e = freq.get(t);
  if (!e) { e = { n: 0, examples: [], shops: new Set() }; freq.set(t, e); }
  e.n += 1;
  e.shops.add(r.shop_id);
  if (e.examples.length < 2) e.examples.push(r.name.slice(0, 64));
}

const ranked = [...freq.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 55);
console.log("Top un-aliased Cyrillic brand tokens among unmatched rows:\n");
for (const [tok, e] of ranked) {
  console.log(`${String(e.n).padStart(4)}  ${tok.padEnd(16)} [${[...e.shops].join(",")}]  e.g. ${e.examples[0]}`);
}
