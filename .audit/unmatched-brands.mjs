// Extract the Cyrillic "lead" (brand-position) token of every UNMATCHED
// competitor listing, frequency-ranked, with examples + the candidate Latin
// brand from our catalog. Drives the brand-alias expansion. Read-only.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { buildIndex, findMatches } from "../src/lib/scrape/matcher.mjs";

const env = Object.fromEntries(
  readFileSync(".env", "utf8").split("\n")
    .filter((l) => l && !l.trimStart().startsWith("#") && l.includes("="))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }),
);
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const shopArg = process.argv[2]; // optional shop name filter

// load all products
const products = [];
for (let from = 0; ; from += 1000) {
  const { data } = await sb.from("products").select("id,name").order("id").range(from, from + 999);
  products.push(...(data ?? []));
  if (!data || data.length < 1000) break;
}
const index = buildIndex(products);

// our catalog's Latin lead-brand vocabulary (first Latin word of each name, lowercased)
const ourBrands = new Map(); // latinToken -> count
for (const p of products) {
  const m = p.name.toLowerCase().match(/[a-z][a-z'&.-]{2,}/);
  if (m) ourBrands.set(m[0], (ourBrands.get(m[0]) || 0) + 1);
}

// shops
const { data: shops } = await sb.from("competitor_shops").select("id,name");
const shopId = shopArg ? shops.find((s) => s.name.toLowerCase().includes(shopArg.toLowerCase()))?.id : null;

// load raw rows
const raw = [];
for (let from = 0; ; from += 1000) {
  let q = sb.from("competitor_products_raw").select("name,shop_id,volume_ml").order("id").range(from, from + 999);
  if (shopId) q = q.eq("shop_id", shopId);
  const { data } = await q;
  raw.push(...(data ?? []));
  if (!data || data.length < 1000) break;
}

// First significant Cyrillic token (brand position). Skip category/stopword-ish leads.
const SKIP = new Set(["уиски","водка","джин","ром","ракия","коняк","бренди","ликьор","вино","шампанско","текила","узо","айриш","скоч","бърбън","блендед","сингъл","малц","ирландско","шотландско","американско","японско","бутилка","оригинален","оригинал","премиум"]);
function leadCyr(name) {
  for (const w of name.toLowerCase().replace(/[„""''«»()\[\]{}.,!?:;]/g, " ").split(/[\s/\\-]+/)) {
    const t = w.replace(/^['"-]+|['"-]+$/g, "");
    if (t.length < 3) continue;
    if (!/[а-я]/.test(t)) return null;       // lead is already Latin → not our problem
    if (SKIP.has(t)) continue;
    return t;
  }
  return null;
}

const unmatchedLead = new Map(); // cyrLead -> {count, examples:Set}
let matched = 0, unmatched = 0;
for (const r of raw) {
  const cands = findMatches(r.name, r.volume_ml, products, index);
  if (cands.length > 0) { matched++; continue; }
  unmatched++;
  const lead = leadCyr(r.name);
  if (!lead) continue;
  if (!unmatchedLead.has(lead)) unmatchedLead.set(lead, { count: 0, ex: new Set() });
  const e = unmatchedLead.get(lead);
  e.count++;
  if (e.ex.size < 2) e.ex.add(r.name.slice(0, 55));
}

console.log(`shop=${shopArg || "ALL"}  matched=${matched}  unmatched=${unmatched}\n`);
console.log("Top unmatched Cyrillic lead brands (count · examples):");
const sorted = [...unmatchedLead.entries()].sort((a, b) => b[1].count - a[1].count);
for (const [lead, e] of sorted.slice(0, 60)) {
  console.log(`  ${String(e.count).padStart(3)}  ${lead.padEnd(16)} | ${[...e.ex].join("  ::  ")}`);
}
