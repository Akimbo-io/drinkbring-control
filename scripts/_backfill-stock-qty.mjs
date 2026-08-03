#!/usr/bin/env node
/**
 * One-off backfill of products.stock_qty (db/053) from live CloudCart variants.
 * Same logic the nightly sync now runs (cloudcart-sync.ts refreshStockQuantities).
 *
 *   node scripts/_backfill-stock-qty.mjs
 */
import { readFileSync } from "node:fs";

const env = Object.fromEntries(
  readFileSync(new URL("../.env", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
);

const BASE = env.CLOUDCART_API_BASE.replace(/\/+$/, "");
const CH = { "X-CloudCart-ApiKey": env.CLOUDCART_API_KEY, Accept: "application/vnd.api+json" };

const byProduct = new Map();
let pages = 0;
for (let page = 1; page <= 80; page++) {
  const res = await fetch(`${BASE}/variants?page%5Bsize%5D=100&page%5Bnumber%5D=${page}`, { headers: CH });
  if (!res.ok) throw new Error(`variants page ${page}: ${res.status}`);
  const json = await res.json();
  pages = page;
  for (const v of json.data ?? []) {
    const pid = v.attributes?.item_id != null ? Number(v.attributes.item_id) : null;
    if (pid == null) continue;
    byProduct.set(pid, (byProduct.get(pid) ?? 0) + (v.attributes?.quantity ?? 0));
  }
  const last = json.meta?.page?.["last-page"] ?? 1;
  if (page >= last || (json.data ?? []).length === 0) break;
}
console.log(`variants swept: ${pages} pages → ${byProduct.size} products`);

const rows = [...byProduct].map(([cloudcart_id, qty]) => ({ cloudcart_id, qty }));
const zero = rows.filter((r) => r.qty <= 0).length;
console.log(`stock: ${rows.length - zero} in stock, ${zero} at qty<=0 (изчерпани)`);

const H = {
  apikey: env.SUPABASE_SERVICE_ROLE_KEY,
  Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
  "Content-Type": "application/json",
};
let updated = 0;
for (let i = 0; i < rows.length; i += 500) {
  const res = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/products_set_stock`, {
    method: "POST",
    headers: H,
    body: JSON.stringify({ p_rows: rows.slice(i, i + 500) }),
  });
  if (!res.ok) throw new Error(`products_set_stock: ${res.status} ${await res.text()}`);
  updated += Number(await res.text()) || 0;
}
console.log(`✅ products.stock_qty updated on ${updated} rows`);
