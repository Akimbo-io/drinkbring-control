#!/usr/bin/env node
/**
 * Match competitor_products_raw rows to our products, write to
 * competitor_prices + stamp matched_product_id on the raw row.
 *
 *   node --env-file=.env scripts/match-competitors.mjs
 *   node --env-file=.env scripts/match-competitors.mjs --shop partydrinks
 *   node --env-file=.env scripts/match-competitors.mjs --dry-run
 */
import process from "node:process";
import { buildIndex, findMatches } from "./scrape/matcher.mjs";
import { envOrDie, log, chunked } from "./scrape/common.mjs";

const argv = (() => {
  const a = process.argv.slice(2);
  const get = (flag) => {
    const i = a.indexOf(flag);
    return i >= 0 ? a[i + 1] : null;
  };
  return {
    shop: get("--shop"),
    dryRun: a.includes("--dry-run"),
    rematchAll: a.includes("--rematch-all"),
  };
})();

const SB_URL = envOrDie("NEXT_PUBLIC_SUPABASE_URL");
// Prefer the service-role key: db/045 revokes the write RPCs (competitor_prices_record,
// competitor_products_raw_mark_matched…) from anon. Falls back to anon pre-045 / locally.
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || envOrDie("NEXT_PUBLIC_SUPABASE_ANON_KEY");
const SB_HEADERS = {
  apikey: SB_KEY,
  Authorization: `Bearer ${SB_KEY}`,
  "Content-Type": "application/json",
};

async function sbGet(path) {
  const res = await fetch(`${SB_URL}/rest/v1${path}`, { headers: SB_HEADERS });
  if (!res.ok) throw new Error(`GET ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

async function sbRpc(name, args) {
  const res = await fetch(`${SB_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: SB_HEADERS,
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`RPC ${name}: ${res.status} ${await res.text()}`);
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Page through all products. */
async function loadAllProducts() {
  const out = [];
  let from = 0;
  const size = 1000;
  for (;;) {
    const res = await fetch(
      `${SB_URL}/rest/v1/products?select=id,name&order=id&limit=${size}&offset=${from}`,
      { headers: SB_HEADERS },
    );
    if (!res.ok) throw new Error(`load products: ${res.status}`);
    const batch = await res.json();
    out.push(...batch);
    if (batch.length < size) break;
    from += size;
  }
  return out;
}

/**
 * (shop_id:product_id) pairs the operator rejected as a wrong match in the
 * dashboard (db/034). The matcher must never re-link these, on a daily run or
 * a --rematch-all. Defensive: before db/034 lands the `kind` column is absent
 * and the filtered query 400s — treat that as "no rejections" so matching
 * still runs.
 */
async function loadRejectedPairs() {
  try {
    const rows = await sbGet(
      "/price_suggestion_dismissals?select=product_id,shop_id&kind=eq.wrong_match",
    );
    return new Set(rows.map((r) => `${r.shop_id}:${r.product_id}`));
  } catch {
    return new Set();
  }
}

async function loadRaw(shopId) {
  // PostgREST caps responses at 1000 rows server-side, so we page manually.
  const shopFilter = shopId ? `&shop_id=eq.${shopId}` : "";
  const matchedFilter = argv.rematchAll ? "" : "&matched_product_id=is.null";
  const pageSize = 1000;
  const out = [];
  let from = 0;
  for (;;) {
    const url = `/competitor_products_raw?select=id,shop_id,url,name,price,currency,volume_ml,in_stock${shopFilter}${matchedFilter}&order=id&limit=${pageSize}&offset=${from}`;
    const batch = await sbGet(url);
    out.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }
  return out;
}

async function main() {
  log("▶ loading products from Supabase");
  const products = await loadAllProducts();
  log(`  ${products.length} products loaded`);

  log("▶ building inverted index");
  const index = buildIndex(products);
  log(`  ${index.index.size} distinct tokens`);

  log(`▶ loading raw competitor rows${argv.shop ? ` (shop=${argv.shop})` : ""}${argv.rematchAll ? "" : " (only unmatched)"}`);
  const raw = await loadRaw(argv.shop);
  log(`  ${raw.length} raw rows`);

  log("▶ loading operator-rejected matches (db/034)");
  const rejected = await loadRejectedPairs();
  log(`  ${rejected.size} rejected (shop, product) pairs — will not re-link`);

  const priceRows = [];
  let matched = 0;
  let unmatched = 0;
  let skippedRejected = 0;
  const samples = { matched: [], unmatched: [] };

  for (const r of raw) {
    const candidates = findMatches(r.name, r.volume_ml, products, index);
    // Never re-link a (shop, product) pair the operator rejected as a wrong
    // match — fall through to the next-best candidate, or leave it unmatched.
    const top = candidates.find(
      (c) => !rejected.has(`${r.shop_id}:${c.productId}`),
    );
    if (candidates.length > 0 && !top) skippedRejected += 1;
    if (top) {
      matched += 1;
      if (samples.matched.length < 5) {
        const product = products.find((p) => p.id === top.productId);
        samples.matched.push({
          raw: r.name,
          matched: product?.name,
          confidence: top.confidence,
        });
      }
      if (!argv.dryRun) {
        await sbRpc("competitor_products_raw_mark_matched", {
          p_id: r.id,
          p_product_id: top.productId,
          p_confidence: top.confidence,
        });
        priceRows.push({
          product_id: String(top.productId),
          shop_id: r.shop_id,
          // normalize stale BGN-tagged raw rows to EUR (statutory rate)
          price:
            r.price != null
              ? String(
                  r.currency === "EUR"
                    ? r.price
                    : Math.round((r.price / 1.95583) * 100) / 100,
                )
              : "",
          currency: "EUR",
          url: r.url,
          match_confidence: String(top.confidence),
          raw_name: r.name,
          raw_volume_ml: r.volume_ml != null ? String(r.volume_ml) : "",
          in_stock: r.in_stock === false ? "false" : "true",
        });
      }
    } else {
      unmatched += 1;
      if (samples.unmatched.length < 5) samples.unmatched.push(r.name);
    }
  }

  // Dedupe by (product_id, shop_id) — when multiple SKUs on the same shop
  // map to one of our products (e.g. 700ml + 1L Crown Royal both → "Crown
  // Royal"), keep the LOWEST price since that's what Frina cares about.
  const dedupedByPair = new Map();
  for (const row of priceRows) {
    const key = `${row.product_id}|${row.shop_id}`;
    const existing = dedupedByPair.get(key);
    if (!existing) { dedupedByPair.set(key, row); continue; }
    // Prefer an in-stock offer over an out-of-stock one; among equals, cheapest.
    const rowIn = row.in_stock !== "false";
    const exIn = existing.in_stock !== "false";
    if (rowIn !== exIn) { if (rowIn) dedupedByPair.set(key, row); continue; }
    const myPrice = Number(row.price ?? Infinity);
    const exPrice = Number(existing.price ?? Infinity);
    if (myPrice < exPrice) dedupedByPair.set(key, row);
  }
  const deduped = [...dedupedByPair.values()];
  log(`  dedupe: ${priceRows.length} → ${deduped.length} unique (product, shop) pairs`);

  if (deduped.length > 0 && !argv.dryRun) {
    for (const batch of chunked(deduped, 200)) {
      const n = await sbRpc("competitor_prices_record", { p_rows: batch });
      log(`  wrote ${n} price rows`);
    }
  }

  console.log("");
  console.log("✅ done");
  console.log(`   matched:   ${matched}/${raw.length} (${((matched / Math.max(1, raw.length)) * 100).toFixed(1)}%)`);
  console.log(`   unmatched: ${unmatched}`);
  if (skippedRejected > 0) {
    console.log(`   skipped:   ${skippedRejected} (operator-rejected wrong matches, db/034)`);
  }
  if (argv.dryRun) console.log(`   (dry-run — no DB writes)`);
  if (samples.matched.length > 0) {
    console.log("\n   sample matches:");
    for (const s of samples.matched) {
      console.log(`     [${s.confidence}] "${s.raw.slice(0, 60)}"`);
      console.log(`              ↪ "${s.matched?.slice(0, 60)}"`);
    }
  }
  if (samples.unmatched.length > 0) {
    console.log("\n   sample unmatched (need adapter tuning or new products in our DB):");
    for (const u of samples.unmatched) {
      console.log(`     "${u.slice(0, 80)}"`);
    }
  }
}

main().catch((e) => {
  console.error("");
  console.error("✗", e.message);
  process.exit(1);
});
