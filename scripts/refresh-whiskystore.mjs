/**
 * Refresh whiskystore.bg competitor prices from a RESIDENTIAL IP.
 *
 * WHY THIS EXISTS: whiskystore.bg sits behind Cloudflare, which 403s requests
 * from datacenter ASNs (Vercel's egress). The nightly cron therefore can't
 * reach it — it has yielded 0 rows since 2026-06-24, and its ~358 matches age
 * out of the 7-day competitor_prices_latest window and vanish from
 * /competitors. The adapter itself is fine: a plain fetch from a residential IP
 * returns 200 with the product JSON. So this script runs the exact same
 * scrape -> raw upsert -> match -> competitor_prices path as the cron's
 * stageScrape + stageMatch, scoped to whiskystore, from wherever you run it.
 *
 * Run it on a machine with a residential IP (your laptop, a home box), on a
 * daily schedule (Windows Task Scheduler / cron), so whiskystore stays fresh:
 *
 *   node --env-file=.env scripts/refresh-whiskystore.mjs
 *   # or, if your Node predates --env-file, it also reads ./.env itself.
 *
 * Idempotent: both RPCs upsert. Needs SUPABASE_SERVICE_ROLE_KEY.
 */
import { readFileSync } from "node:fs";
import { listProducts } from "../src/lib/scrape/whiskystore.mjs";
import { buildIndex, findMatches } from "../src/lib/scrape/matcher.mjs";

// Load ./.env if the vars aren't already in the environment (so it works with
// or without Node's --env-file).
if (!process.env.NEXT_PUBLIC_SUPABASE_URL) {
  try {
    for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
      if (!line || line.startsWith("#") || !line.includes("=")) continue;
      const i = line.indexOf("=");
      process.env[line.slice(0, i).trim()] ??= line.slice(i + 1).trim();
    }
  } catch {
    /* no .env file — rely on the ambient environment */
  }
}

const SB = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SB || !SVC) {
  console.error("missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}

const BGN_PER_EUR = 1.95583;
const todaySofia = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Sofia" });

async function rest(path) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const res = await fetch(`${SB}/rest/v1/${path}&limit=1000&offset=${from}`, {
      headers: { apikey: ANON, authorization: `Bearer ${ANON}` },
    });
    if (!res.ok) throw new Error(`${res.status} on ${path}: ${await res.text()}`);
    const rows = await res.json();
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

async function rpc(fn, p_rows) {
  const res = await fetch(`${SB}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: SVC, authorization: `Bearer ${SVC}`, "content-type": "application/json" },
    body: JSON.stringify({ p_rows }),
  });
  if (!res.ok) throw new Error(`rpc ${fn} ${res.status}: ${await res.text()}`);
  return await res.json();
}

console.log(`whiskystore refresh — scrape_date ${todaySofia}`);

// 1. scrape (works from a residential IP)
const rows = [];
for await (const r of listProducts()) rows.push(r);
console.log(`scraped ${rows.length} rows`);
if (rows.length === 0) {
  console.error("0 rows scraped (Cloudflare block?) — aborting, prod untouched");
  process.exit(1);
}

// 2. upsert raw (scraped_at defaults to now())
let rawUp = 0;
for (let i = 0; i < rows.length; i += 100) {
  rawUp += Number(await rpc("competitor_products_raw_upsert", rows.slice(i, i + 100))) || 0;
}
console.log(`raw upserted: ${rawUp}`);

// 3. match in memory (mirrors stageMatch)
const products = await rest("products?select=id,name,price&order=id");
const index = buildIndex(products);
const wrong = await rest(
  "price_suggestion_dismissals?select=product_id,shop_id&kind=eq.wrong_match",
).catch(() => []);
const wrongKeys = new Set(wrong.map((w) => `${w.product_id}|${w.shop_id}`));
const toEur = (price, cur) =>
  price == null
    ? null
    : cur === "EUR"
      ? Number(price)
      : Math.round((Number(price) / BGN_PER_EUR) * 100) / 100;

const byPair = new Map();
let matched = 0;
for (const r of rows) {
  const vol = r.volume_ml === "" || r.volume_ml == null ? null : Number(r.volume_ml);
  const cands = findMatches(r.name, vol, products, index);
  if (cands.length === 0) continue;
  const top = cands.find((c) => !wrongKeys.has(`${c.productId}|whiskystore`));
  if (!top) continue;
  matched += 1;
  const eur = toEur(r.price, r.currency);
  const row = {
    product_id: String(top.productId),
    shop_id: "whiskystore",
    scrape_date: todaySofia,
    price: eur != null ? String(eur) : "",
    currency: "EUR",
    url: r.url,
    match_confidence: String(top.confidence),
    raw_name: r.name,
    raw_volume_ml: vol != null ? String(vol) : "",
    in_stock: "true",
  };
  const k = `${row.product_id}|${row.shop_id}`;
  const ex = byPair.get(k);
  if (!ex || Number(row.price || "Infinity") < Number(ex.price || "Infinity")) byPair.set(k, row);
}
const deduped = [...byPair.values()];
console.log(`matched ${matched} rows -> ${deduped.length} distinct (product,shop) pairs`);

// 4. record competitor_prices
let written = 0;
for (let i = 0; i < deduped.length; i += 200) {
  written += Number(await rpc("competitor_prices_record", deduped.slice(i, i + 200))) || 0;
}
console.log(`competitor_prices written: ${written}`);
console.log(`DONE — ${deduped.length} whiskystore products priced ${todaySofia}`);
