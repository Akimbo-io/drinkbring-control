/** Probe: does GET /variants?filter[sku]=X return just that variant (id+item_id)? */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const base = process.env.CLOUDCART_API_BASE!;
const key = process.env.CLOUDCART_API_KEY!;
const headers = { "X-CloudCart-ApiKey": key, "Content-Type": "application/vnd.api+json" };
for (const sku of ["9", "22692", "22688"]) {
  const url = `${base}/variants?filter%5Bsku%5D=${sku}&page%5Bsize%5D=5`;
  const res = await fetch(url, { headers });
  const body: any = await res.json().catch(() => ({}));
  const rows = (body.data ?? []).map((v: any) => ({
    variantId: v.id, sku: v.attributes?.sku, item_id: v.attributes?.item_id,
    price: v.attributes?.price, qty: v.attributes?.quantity,
  }));
  console.log(`sku=${sku} -> status ${res.status}, ${rows.length} row(s):`, JSON.stringify(rows));
}
