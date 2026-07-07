#!/usr/bin/env node
/**
 * Pull the full DrinkBring catalog from CloudCart into Supabase.
 *
 *   node --env-file=.env scripts/sync-cloudcart.mjs [--page-size 200] [--limit 5]
 *
 * Idempotent. Matches on `url`. Preserves ai_description / ai_enriched_at /
 * sku. Updates everything else CloudCart says, plus cloudcart_id + raw blob.
 *
 * --limit N stops after N pages (useful for smoke testing).
 */
import process from "node:process";

const argv = (() => {
  const a = process.argv.slice(2);
  const get = (flag, def) => {
    const i = a.indexOf(flag);
    return i >= 0 ? a[i + 1] : def;
  };
  return {
    // CloudCart caps page.size at 100 (HTTP 400 above that).
    pageSize: Math.min(Number(get("--page-size", "100")), 100),
    limit: get("--limit", null) ? Number(get("--limit", null)) : null,
  };
})();

const CC_BASE = process.env.CLOUDCART_API_BASE;
const CC_KEY = process.env.CLOUDCART_API_KEY;
const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
// Prefer the service-role key: db/045 revokes the write RPCs (products_cloudcart_upsert…)
// from anon, so a service key is required to run this after that migration. Falls
// back to the anon key for pre-045 / local use.
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!CC_BASE || !CC_KEY) {
  console.error("✗ missing CLOUDCART_API_BASE or CLOUDCART_API_KEY in .env");
  process.exit(1);
}
if (!SB_URL || !SB_KEY) {
  console.error("✗ missing NEXT_PUBLIC_SUPABASE_URL or _ANON_KEY in .env");
  process.exit(1);
}

const CC_HEADERS = {
  "X-CloudCart-ApiKey": CC_KEY,
  Accept: "application/vnd.api+json",
};

const SB_HEADERS = {
  apikey: SB_KEY,
  Authorization: `Bearer ${SB_KEY}`,
  "Content-Type": "application/json",
};

function fmt(n) {
  return Number(n).toLocaleString("bg-BG");
}

// Mirror of src/lib/cloudcart.ts throttle: react to X-Ratelimit-Remaining /
// X-Ratelimit-Reset so we never bounce off 429s. Default plan: 100/min.
let rateLimit = null;
const SAFETY_BUFFER = 5;
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

async function awaitSlot() {
  if (!rateLimit) return;
  const now = Date.now();
  if (rateLimit.remaining <= SAFETY_BUFFER && rateLimit.resetEpochMs > now) {
    const wait = rateLimit.resetEpochMs - now + 50;
    console.error(`  ⏳ rate limit window almost empty — sleep ${Math.round(wait / 1000)}s`);
    await sleep(wait);
    return;
  }
  const minSpacingMs = 60_000 / Math.max(1, rateLimit.limit);
  const sinceLast = now - rateLimit.updatedAt;
  if (sinceLast < minSpacingMs) await sleep(minSpacingMs - sinceLast);
}

function parseRl(headers) {
  const limit = Number(headers.get("x-ratelimit-limit"));
  const remaining = Number(headers.get("x-ratelimit-remaining"));
  const reset = Number(headers.get("x-ratelimit-reset"));
  if (!Number.isFinite(limit) || !Number.isFinite(remaining)) return;
  rateLimit = {
    limit,
    remaining,
    resetEpochMs: Number.isFinite(reset) ? reset * 1000 : Date.now() + 60_000,
    updatedAt: Date.now(),
  };
}

async function ccGet(url) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    await awaitSlot();
    const res = await fetch(url, { headers: CC_HEADERS });
    parseRl(res.headers);
    if (res.status === 429) {
      const wait = Number(res.headers.get("retry-after") ?? "30");
      console.error(`  ⏳ 429 from CloudCart — sleep ${wait}s (attempt ${attempt})`);
      await sleep((wait + 1) * 1000);
      continue;
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`CloudCart ${res.status} on ${url}\n${body.slice(0, 300)}`);
    }
    return await res.json();
  }
  throw new Error("Too many 429s from CloudCart — giving up");
}

function indexIncluded(included) {
  const categories = new Map();
  const vendors = new Map();
  const images = new Map();
  for (const r of included ?? []) {
    if (r.type === "categories") categories.set(r.id, r.attributes?.name);
    else if (r.type === "vendors") vendors.set(r.id, r.attributes?.name);
    else if (r.type === "images") images.set(r.id, r.attributes?.src);
  }
  return { categories, vendors, images };
}

function toRow(p, ix) {
  const a = p.attributes ?? {};
  if (a.deleted_at) return null;

  const url = `https://drinkbring.com/product/${a.url_handle}`;
  const catId = p.relationships?.category?.data?.id ?? null;
  const venId = p.relationships?.vendor?.data?.id ?? null;
  const imgId = p.relationships?.image?.data?.id ?? null;

  const availability =
    a.is_hidden === 1
      ? "Discontinued"
      : a.active === "no" || a.draft === "yes"
        ? "OutOfStock"
        : "InStock";

  const price = a.price_from != null ? Number((a.price_from / 100).toFixed(2)) : null;

  return {
    url,
    sku: String(p.id),
    name: a.name,
    description: a.description,
    category: catId ? (ix.categories.get(catId) ?? null) : null,
    brand_name: venId ? (ix.vendors.get(venId) ?? null) : null,
    image: imgId ? (ix.images.get(imgId) ?? null) : null,
    price: price != null ? String(price) : "",
    currency: "EUR", // CloudCart operates in EUR since the 2026 euro switch
    availability,
    scraped_at: a.date_modified || a.date_added,
    cloudcart_id: String(p.id),
    cloudcart_raw: a,
  };
}

async function upsertBatch(rows) {
  const url = `${SB_URL}/rest/v1/rpc/products_cloudcart_upsert`;
  const res = await fetch(url, {
    method: "POST",
    headers: SB_HEADERS,
    body: JSON.stringify({ p_rows: rows }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Supabase RPC ${res.status}: ${body.slice(0, 400)}`);
  }
  // RPC returns the row count as a plain number
  const text = await res.text();
  return Number(text) || rows.length;
}

async function main() {
  console.log(`▶ Pulling CloudCart catalog from ${CC_BASE} into ${SB_URL}`);
  const first = await ccGet(
    `${CC_BASE}/products?page%5Bsize%5D=${argv.pageSize}&page%5Bnumber%5D=1&include=image,category,vendor`,
  );
  const total = first.meta?.page?.total ?? 0;
  const lastPage = first.meta?.page?.["last-page"] ?? 1;
  const pages = argv.limit ? Math.min(lastPage, argv.limit) : lastPage;

  console.log(
    `  catalog: ${fmt(total)} products across ${fmt(lastPage)} pages (size ${argv.pageSize})`,
  );
  if (argv.limit) console.log(`  --limit ${argv.limit} → syncing first ${pages} pages only`);

  let processed = 0;
  let upserted = 0;
  let skipped = 0;

  const handlePage = async (json, pageNum) => {
    const ix = indexIncluded(json.included);
    const rows = [];
    for (const p of json.data) {
      const r = toRow(p, ix);
      if (r) rows.push(r);
      else skipped += 1;
    }
    if (rows.length > 0) {
      const n = await upsertBatch(rows);
      upserted += n;
    }
    processed += json.data.length;
    const pct = ((processed / (argv.limit ? pages * argv.pageSize : total)) * 100).toFixed(1);
    console.log(
      `  ✓ page ${pageNum}/${pages} — batch ${json.data.length} rows | total ${fmt(processed)} processed (${pct}%)`,
    );
  };

  await handlePage(first, 1);

  for (let p = 2; p <= pages; p++) {
    const json = await ccGet(
      `${CC_BASE}/products?page%5Bsize%5D=${argv.pageSize}&page%5Bnumber%5D=${p}&include=image,category,vendor`,
    );
    await handlePage(json, p);
  }

  console.log("");
  console.log(`✅ done`);
  console.log(`   processed: ${fmt(processed)}`);
  console.log(`   upserted:  ${fmt(upserted)}`);
  console.log(`   skipped:   ${fmt(skipped)} (deleted_at not null)`);
}

main().catch((e) => {
  console.error("");
  console.error("✗ sync failed:", e.message);
  process.exit(1);
});
