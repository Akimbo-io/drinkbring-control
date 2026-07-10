/**
 * Adapter for avanti-bg.com (note: avanti-bg.com, NOT avanti.bg).
 *
 * Platform: WooCommerce (WordPress). It exposes the WooCommerce Store API,
 * which returns clean JSON — far more reliable than HTML scraping, so we hit
 * that directly with fetch() and skip cheerio entirely.
 *
 *   GET {BASE}/wp-json/wc/store/v1/products?per_page=100&page=<N>&category=<ID>
 *
 * The shop is ~60% non-alcohol (candy, snacks, coffee), so we sweep ONLY the
 * confirmed-live alcohol category IDs and dedupe products by id across them
 * (a bottle is commonly filed under several categories, e.g. a flavoured
 * whisky also tagged "Ликьор").
 *
 * Per product (JSON fields, verified 2026-06-22):
 *   name      = p.name                       (e.g. "УИСКИ ТУЛИБЪРДИН 18Г. 0.7Л")
 *   url       = p.permalink                  (already absolute)
 *   price     = p.prices.price is an INTEGER STRING in MINOR units, with
 *               p.prices.currency_minor_unit (=2). "1405" -> 14.05. This already
 *               reflects an active sale (regular_price / sale_price also exist).
 *               currency_code is "EUR"; if it ever reads "BGN" we convert /1.95583.
 *   image     = p.images?.[0]?.src ?? ""
 *
 * parseVolumeMl handles the Cyrillic "0.7Л" form; parseAbv reads "40% ABV".
 */
import { parsePriceEur, parseVolumeMl, parseAbv, BGN_PER_EUR, log } from "./common.mjs";

export const id = "avanti";
export const domain = "avanti-bg.com";
export const paceMs = 1500;

const BASE = "https://avanti-bg.com";

// Confirmed-live alcohol category IDs. The shop's other categories are food.
const CATEGORIES = [
  { id: 168, slug: "whiskey" },
  { id: 169, slug: "wine" },
  { id: 177, slug: "other-drinks" },
  { id: 176, slug: "vodka" },
  { id: 175, slug: "brandy-rakia" },
  { id: 188, slug: "gin" },
  { id: 191, slug: "beer" },
];

const PER_PAGE = 100;
const MAX_PAGES = 30; // safety bound per category

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Accept-Language": "bg-BG,bg;q=0.9,en;q=0.8",
  Accept: "application/json, text/plain, */*",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
let lastHitAt = 0;

/** Paced JSON fetch with light retry on 5xx / network errors. */
async function fetchJson(url) {
  const since = Date.now() - lastHitAt;
  if (since < paceMs) await sleep(paceMs - since);

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const ctrl = new AbortController();
      const timeout = setTimeout(() => ctrl.abort(), 20_000);
      const res = await fetch(url, { headers: HEADERS, signal: ctrl.signal, redirect: "follow" });
      clearTimeout(timeout);
      lastHitAt = Date.now();
      if (res.status >= 500 && attempt < 3) {
        await sleep(2_000 * attempt);
        continue;
      }
      if (!res.ok) throw new Error(`${res.status} ${res.statusText} on ${url}`);
      return await res.json();
    } catch (e) {
      if (attempt === 3) throw e;
      await sleep(2_000 * attempt);
    }
  }
  throw new Error("unreachable");
}

/** Convert p.prices into a EUR string, honouring minor units and currency. */
function priceEurString(prices) {
  if (!prices) return "";
  const minor = Number(prices.currency_minor_unit ?? 2);
  const raw = Number(prices.price);
  if (!Number.isFinite(raw) || raw <= 0) return "";
  let eur = raw / 10 ** (Number.isFinite(minor) ? minor : 2);
  // currency_code is "EUR" in practice; defensively convert if BGN ever appears.
  if (String(prices.currency_code).toUpperCase() === "BGN") eur = eur / BGN_PER_EUR;
  if (!Number.isFinite(eur) || eur <= 0) return "";
  return String(Math.round(eur * 100) / 100);
}

function toRow(p, cat) {
  const name = (p?.name ?? "").trim();
  const url = p?.permalink ?? "";
  if (!name || !url) return null;
  const price = priceEurString(p.prices);
  if (!price) return null; // skip 0/unpriced products
  return {
    shop_id: id,
    url,
    name,
    price,
    currency: "EUR",
    volume_ml: parseVolumeMl(name) ?? "",
    abv: parseAbv(name) ?? "",
    brand: "",
    category: cat.slug,
    image: p?.images?.[0]?.src ?? "",
    // WooCommerce Store API stock flag. OOS products still carry a price, so we
    // keep them but mark them out of stock. Fail-open: only false when the API
    // explicitly says so.
    in_stock: p?.is_in_stock !== false,
    raw: { source: id },
  };
}

export async function* listProducts() {
  const seen = new Set(); // product id — dedupe across overlapping categories
  for (const cat of CATEGORIES) {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const url = `${BASE}/wp-json/wc/store/v1/products?per_page=${PER_PAGE}&page=${page}&category=${cat.id}`;
      let batch;
      try {
        batch = await fetchJson(url);
      } catch (e) {
        log(`  ${id}/${cat.slug} p${page} failed: ${e.message}`);
        break;
      }
      if (!Array.isArray(batch) || batch.length === 0) break;

      let yielded = 0;
      for (const p of batch) {
        if (p?.id != null) {
          if (seen.has(p.id)) continue;
          seen.add(p.id);
        }
        const row = toRow(p, cat);
        if (row) {
          yielded++;
          yield row;
        }
      }
      log(`  ${id}/${cat.slug} p${page} → ${yielded} products (of ${batch.length})`);

      if (batch.length < PER_PAGE) break; // last page
    }
  }
}

// parsePriceEur is imported to keep the helper set aligned with sibling
// adapters and available for any future HTML-fallback path.
void parsePriceEur;
