/**
 * Reads OUR OWN storefront (drinkbring.com) for catalog-promotion prices.
 *
 * Why this exists: CloudCart applies promotions at the storefront, so the admin
 * API we sync from reports the REGULAR price (products.price) even when a
 * product is discounted. Each category page, however, embeds a JSON object per
 * product carrying BOTH prices:
 *
 *   {"type":"product","id":5278,...,"price":229.57,"discount_price":163,"currency":"EUR"}
 *
 *   - `id`             → the CloudCart product id (= our products.cloudcart_id)
 *   - `price`          → regular price (EUR)
 *   - `discount_price` → effective price (EUR), or "" when not discounted
 *
 * We sweep every category in the sitemap, parse those objects, and return one
 * row per product with its effective discount (null when it sells at regular).
 * Slashes in the embedded JSON are escaped (https:\/\/…), so we key off `id`,
 * never the url.
 */
import { fetchHtml, log } from "./common.mjs";

export const id = "drinkbring";
export const domain = "drinkbring.com";
const BASE = "https://drinkbring.com";

/** All /category/<slug> URLs from the storefront sitemap index. */
export async function listCategoryUrls() {
  const xml = await fetchHtml(`${BASE}/sitemap/category/1.xml`, { paceMs: 300 });
  const urls = [...xml.matchAll(/<loc>(https:\/\/drinkbring\.com\/category\/[^<]+)<\/loc>/g)]
    .map((m) => m[1]);
  return [...new Set(urls)];
}

/**
 * Parse one category page's embedded product JSON.
 * Returns [{ cloudcartId, price, discountPrice|null }] — discountPrice is set
 * only when a genuine promotion is active (0 < discount_price < price).
 */
export function parseDiscounts(html) {
  const out = [];
  // Each product object is introduced by `"type":"product"`. Within its chunk,
  // the first `"id":N` is the product id, and the price/discount_price/currency
  // triple is a tight, reliable anchor.
  for (const chunk of html.split('"type":"product"')) {
    const idM = chunk.match(/^,"id":(\d+)/);
    if (!idM) continue;
    const m = chunk.match(
      /"price":([\d.]+),"discount_price":("[^"]*"|[\d.]+),"currency"/,
    );
    if (!m) continue;
    const cloudcartId = Number(idM[1]);
    const price = Number(m[1]);
    const rawDp = m[2].replace(/"/g, "");
    const dp = rawDp === "" ? null : Number(rawDp);
    const discountPrice =
      dp != null && Number.isFinite(dp) && dp > 0 && dp < price ? dp : null;
    if (Number.isFinite(cloudcartId) && Number.isFinite(price)) {
      out.push({ cloudcartId, price, discountPrice });
    }
  }
  return out;
}

/** A full category page holds 72 product cards; fewer ⇒ last page. */
const PAGE_FULL = 72;
const MAX_PAGES = 25; // safety cap per category (72 × 25 = 1800 items)

/**
 * Sweep every category — paginated to full coverage — and return one row per
 * product seen, deduped by cloudcart id: { cloudcart_id, discount_price }.
 * discount_price is the effective price when discounted, else null (so the
 * recorder clears any stale promotion). Categories/pages that 404 or fail are
 * skipped, not fatal. A product appearing in several categories keeps its
 * discounted reading if ANY category shows it on promotion.
 *
 * `deadlineAt` (epoch ms) is a HARD wall-clock stop: the storefront outgrew the
 * 300s Vercel cap, so an unbounded sweep was killed mid-run every night since
 * 2026-06-21, writing zero rows and leaving discount data 15 days stale while
 * the cron reported success. On deadline we stop sweeping and RETURN what we
 * have (idempotent partial), so the caller still writes fresh prices and the
 * run leaves a real trace. `onCutoff` flags that a stop happened.
 *
 * @param {{ deadlineAt?: number, onCutoff?: () => void }} [opts]
 */
export async function collectDiscounts({ deadlineAt = Infinity, onCutoff } = {}) {
  const byId = new Map(); // cloudcartId -> { cloudcart_id, discount_price }
  let categories;
  try {
    categories = await listCategoryUrls();
  } catch (e) {
    log(`  drinkbring discounts: sitemap failed: ${e.message}`);
    return [];
  }
  log(`  drinkbring discounts: ${categories.length} categories`);

  const absorb = (rows) => {
    for (const r of rows) {
      const prev = byId.get(r.cloudcartId);
      const discount_price =
        r.discountPrice != null ? r.discountPrice : (prev?.discount_price ?? null);
      byId.set(r.cloudcartId, { cloudcart_id: r.cloudcartId, discount_price });
    }
  };

  // Rotate the starting category each run. When the sweep can't finish inside
  // the deadline (the catalog outgrew the 300s cap), a fixed order would starve
  // the same tail categories forever; rotating means successive nights cover
  // different slices, so the whole catalog refreshes over a few runs.
  const shift = Math.floor(Date.now() / 86_400_000) % categories.length;
  for (let n = 0; n < categories.length; n++) {
    const base = categories[(n + shift) % categories.length];
    if (Date.now() >= deadlineAt) {
      log(`  drinkbring discounts: deadline reached, ${byId.size} products so far (partial)`);
      if (onCutoff) onCutoff();
      break;
    }
    const seenHere = new Set(); // guard: a category that ignores ?page loops to p1
    for (let page = 1; page <= MAX_PAGES; page++) {
      if (Date.now() >= deadlineAt) {
        if (onCutoff) onCutoff();
        break;
      }
      const url = page === 1 ? base : `${base}?page=${page}`;
      let html;
      try {
        // Our own site — pace lightly so the full paginated sweep fits one
        // 300s cron (partial writes are idempotent, but we'd rather complete).
        html = await fetchHtml(url, { paceMs: 150 });
      } catch (e) {
        if (page === 1) log(`  ${url} failed: ${e.message}`);
        break; // a failed/404 page ends this category
      }
      const rows = parseDiscounts(html);
      if (rows.length === 0) break; // past the last page
      const fresh = rows.filter((r) => !seenHere.has(r.cloudcartId));
      if (fresh.length === 0) break; // repeated page ⇒ pagination exhausted/looping
      for (const r of fresh) seenHere.add(r.cloudcartId);
      absorb(rows);
      if (rows.length < PAGE_FULL) break; // short page ⇒ last page
    }
  }
  return [...byId.values()];
}
