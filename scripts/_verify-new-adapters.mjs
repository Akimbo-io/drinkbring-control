#!/usr/bin/env node
/**
 * READ-ONLY verification of the 3 new competitor adapters.
 * Scrapes a small live sample from each, runs the production matcher against our
 * real catalog, and reports match rate + sample links. NO database writes.
 *
 *   node --env-file=.env scripts/_verify-new-adapters.mjs
 */
import process from "node:process";
import * as whiskystore from "./scrape/whiskystore.mjs";
import * as nokov from "./scrape/nokov.mjs";
import * as avanti from "./scrape/avanti.mjs";
import { buildIndex, findMatches } from "./scrape/matcher.mjs";

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const H = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` };

async function loadProducts() {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const r = await fetch(
      `${SB_URL}/rest/v1/products?select=id,name&order=id&limit=1000&offset=${from}`,
      { headers: H },
    );
    const rows = await r.json();
    if (!Array.isArray(rows) || rows.length === 0) break;
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

const SAMPLE = Number(process.env.SAMPLE || 100);

const products = await loadProducts();
const index = buildIndex(products);
const byId = new Map(products.map((p) => [p.id, p.name]));
console.log(`Loaded ${products.length} catalog products.\n`);

for (const ad of [whiskystore, nokov, avanti]) {
  let n = 0;
  let matched = 0;
  let priced = 0;
  const samples = [];
  try {
    for await (const row of ad.listProducts()) {
      n += 1;
      if (row.price !== "" && row.price != null) priced += 1;
      const vol = row.volume_ml === "" || row.volume_ml == null ? null : Number(row.volume_ml);
      const cands = findMatches(row.name, vol, products, index);
      if (cands.length) {
        matched += 1;
        if (samples.length < 8) {
          samples.push(
            `${row.name}  →  ${byId.get(cands[0].productId)}  [conf ${cands[0].confidence}, €${row.price}]`,
          );
        }
      }
      if (n >= SAMPLE) break;
    }
  } catch (e) {
    console.log(`  ${ad.id}: scrape error ${e.message}`);
  }
  const pct = n ? Math.round((matched / n) * 100) : 0;
  console.log(
    `=== ${ad.id} === sampled ${n}, priced ${priced}/${n}, matched ${matched}/${n} (${pct}%)`,
  );
  for (const s of samples) console.log("  ✓ " + s);
  console.log("");
}
