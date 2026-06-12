/**
 * Adapter for whiskeybrands.bg.
 *
 * Drupal Commerce (Gavias theme).
 *   - Categories: /bg/c/<cyrillic-slug>  (URL-encoded cyrillic)
 *   - Cards: .product-content (~24 per page)
 *   - Title + URL: a.title[href] (relative, /bg/p/...)
 *   - Price: .final-price → "74,99 € (146,67 лв)" — parsePriceEur handles
 *   - Image: .item-image img[src] (relative)
 *   - Pagination: ?page=N (Drupal default, 0-indexed often — we'll try both)
 *
 * Catalog is small (~24 products per category visible) — only sweep a few.
 */
import { load } from "cheerio";
import {
  fetchHtml,
  parsePriceEur,
  parseVolumeMl,
  parseAbv,
  log,
} from "./common.mjs";

export const id = "whiskeybrands";
export const domain = "whiskeybrands.bg";
export const paceMs = 1500;

const BASE = "https://whiskeybrands.bg";

// Drupal Commerce uses cyrillic slugs URL-encoded. Listed raw here for
// readability; encodeURI() runs them through. The site has a quirk where
// "текила" is actually slugged "tекила" (Latin t + cyrillic), kept verbatim.
const CATEGORY_SLUGS = [
  "шотландско-уиски",
  "ирландско-уиски",
  "американско-уиски",
  "японско-уиски",
  "тайванско-уиски",
  "водка",
  "коняк",
  "ракия",
  "tекила", // sic — site slug starts with Latin "t"
];

async function scrapeCategoryPage(slug, page) {
  // Drupal pager is 0-indexed but ?page=0 = first page (which we get without param)
  const path = `/bg/c/${encodeURIComponent(slug)}`;
  const url = page === 1 ? `${BASE}${path}` : `${BASE}${path}?page=${page - 1}`;
  const html = await fetchHtml(url);
  const $ = load(html);
  const out = [];
  $(".product-content").each((_, el) => {
    const $card = $(el);
    const $title = $card.find("a.title").first();
    const name = $title.text().trim();
    const hrefRaw = $title.attr("href");
    if (!name || !hrefRaw) return;
    const href = hrefRaw.startsWith("http") ? hrefRaw : `${BASE}${hrefRaw}`;

    const priceTxt =
      $card.find(".final-price").first().text().trim() ||
      $card.find(".price").first().text().trim();
    const price = parsePriceEur(priceTxt || $card.text());

    const imgRaw = $card.find("img").first().attr("src");
    const img = imgRaw
      ? imgRaw.startsWith("http")
        ? imgRaw
        : `${BASE}${imgRaw}`
      : "";

    out.push({
      shop_id: id,
      url: href,
      name,
      price: price != null ? String(price) : "",
      currency: "EUR",
      volume_ml: parseVolumeMl(name) ?? "",
      abv: parseAbv(name) ?? "",
      brand: "",
      category: slug,
      image: img,
      raw: { source: "whiskeybrands", page },
    });
  });
  return out;
}

export async function* listProducts() {
  for (const slug of CATEGORY_SLUGS) {
    for (let page = 1; page <= 30; page++) {
      let batch;
      try {
        batch = await scrapeCategoryPage(slug, page);
      } catch (e) {
        log(`  ${id}/${slug} p${page} failed: ${e.message}`);
        break;
      }
      if (batch.length === 0) break;
      log(`  ${id}/${slug} p${page} → ${batch.length} products`);
      yield* batch;
      if (batch.length < 12) break;
    }
  }
}
