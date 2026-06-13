/**
 * Adapter for didico.bg.
 *
 * OpenCart storefront (image/catalog/ paths, /home /login /wishlist routes).
 * A GENERAL drinks shop — crucially it carries WINE, the category our other
 * four competitors (all spirits-focused) don't, so it adds price intel where
 * we previously had none.
 *
 *   - Categories: /vino/<slug>, /alcohol/<slug> (Latin slugs)
 *   - Cards: .product-thumb (48 per page)
 *   - Name: .caption .name (clean, e.g. "Вино Salla Estate Cabernet Franc 750ml")
 *   - URL:  a.product-img[href] (absolute)
 *   - Price: .price-new → "17,89€ (34.99 лв.)" — parsePriceEur prefers the €
 *   - Pagination: ?page=N, footer "Показани са от X до Y от TOTAL резултата"
 *
 * No Cloudflare gate (unlike whiskystore/meik98), so a plain fetch works.
 */
import { load } from "cheerio";
import {
  fetchHtml,
  parsePriceEur,
  parseVolumeMl,
  parseAbv,
  log,
} from "./common.mjs";

export const id = "didico";
export const domain = "didico.bg";
export const paceMs = 1500;

const BASE = "https://didico.bg";

// Wine first (net-new coverage), then the main spirits (extra competitor
// prices on SKUs we already track). Unknown slugs just yield nothing and the
// loop moves on, so a closed category is harmless.
const CATEGORY_PATHS = [
  "/vino/cherveno-vino",
  "/vino/bqlo-vino",
  "/vino/penlivo-vino",
  "/vino/roze",
  "/vino/desertni-vina",
  "/alcohol/uiski",
  "/alcohol/vodka",
  "/alcohol/djin",
  "/alcohol/rom",
  "/alcohol/rakia",
  "/alcohol/konyak-i-brendi",
  "/alcohol/likyori",
  "/alcohol/tekila",
];

function scrapeCard($, el, path) {
  const $card = $(el);
  const name = $card.find(".caption .name").first().text().trim();
  const hrefRaw = $card.find("a.product-img").first().attr("href")
    || $card.find(".caption .name a").first().attr("href");
  if (!name || !hrefRaw) return null;
  const url = hrefRaw.startsWith("http") ? hrefRaw : `${BASE}${hrefRaw}`;

  // .price-new on sale items, .price-normal otherwise; fall back to the whole
  // price block. parsePriceEur takes the first € figure (the canonical one).
  const priceTxt =
    $card.find(".price-new").first().text().trim() ||
    $card.find(".price-normal").first().text().trim() ||
    $card.find(".price").first().text().trim();
  const price = parsePriceEur(priceTxt);

  const imgRaw = $card.find("img").first().attr("src") || "";
  const image = imgRaw && !imgRaw.startsWith("http") ? `${BASE}${imgRaw}` : imgRaw;

  return {
    shop_id: id,
    url,
    name,
    price: price != null ? String(price) : "",
    currency: "EUR",
    volume_ml: parseVolumeMl(name) ?? "",
    abv: parseAbv(name) ?? "",
    brand: "",
    category: path.replace(/^\//, ""),
    image,
    raw: { source: "didico", path },
  };
}

async function scrapeCategoryPage(path, page) {
  const url = page === 1 ? `${BASE}${path}` : `${BASE}${path}?page=${page}`;
  const html = await fetchHtml(url, { paceMs });
  const $ = load(html);
  const out = [];
  $(".product-thumb").each((_, el) => {
    const row = scrapeCard($, el, path);
    if (row) out.push(row);
  });
  return out;
}

export async function* listProducts() {
  const seen = new Set(); // url — guard against pagination looping to page 1
  for (const path of CATEGORY_PATHS) {
    for (let page = 1; page <= 40; page++) {
      let batch;
      try {
        batch = await scrapeCategoryPage(path, page);
      } catch (e) {
        log(`  ${id}${path} p${page} failed: ${e.message}`);
        break;
      }
      const fresh = batch.filter((r) => !seen.has(r.url));
      if (fresh.length === 0) break; // empty page or fully-repeated → category done
      for (const r of fresh) seen.add(r.url);
      log(`  ${id}${path} p${page} → ${fresh.length} products`);
      yield* fresh;
      if (batch.length < 48) break; // last page (full page is 48)
    }
  }
}
