/**
 * Adapter for drinkstrade.bg.
 *
 * WooCommerce + Woodmart theme.
 *   - Categories: /product-category/alkoholni-napitki/<slug>/
 *   - Cards: .wd-product (12 per page)
 *   - Name + URL: h3.wd-entities-title > a
 *   - Price BGN: span.amount-bgn bdi → "20.99 лв."
 *   - Image: img.attachment-woocommerce_thumbnail[data-src] (lazy-loaded)
 *   - Pagination: /page/N/ (WP standard, stops returning .wd-product when done)
 *
 * Total whisky alone ≈ 616 items as of 2026-05-30 (51 pages).
 */
import { load } from "cheerio";
import {
  fetchHtml,
  parsePriceEur,
  parseVolumeMl,
  parseAbv,
  log,
} from "./common.mjs";

export const id = "drinkstrade";
export const domain = "drinkstrade.bg";
export const paceMs = 1500;

const BASE = "https://drinkstrade.bg/product-category/alkoholni-napitki";

// Subcategories that overlap with our spirits-heavy catalog. Verified live
// 2026-05-30 — drinkstrade uses dzhin (not djin), tekila-meskal (not tekila),
// likyor (not likyori), anasonovi (not anasonovi-napitki). Konyak-i-brendi
// works here even though sid uses brendi-konyak. Quirky.
const CATEGORY_SLUGS = [
  "uiski",
  "vodka",
  "dzhin",
  "rom",
  "konyak-i-brendi",
  "tekila-meskal",
  "likyor",
  "anasonovi",
  "rakiya",
  "vermut",
];

async function scrapeCategoryPage(slug, page) {
  const url =
    page === 1
      ? `${BASE}/${slug}/`
      : `${BASE}/${slug}/page/${page}/`;
  const html = await fetchHtml(url);
  const $ = load(html);
  const out = [];
  $(".wd-product").each((_, el) => {
    const $card = $(el);
    const $titleAnchor = $card.find("h3.wd-entities-title a").first();
    const name = $titleAnchor.text().trim();
    const href = $titleAnchor.attr("href");
    if (!name || !href) return;

    // Price: prefer the BGN amount-bgn span; fall back to whole card text.
    const bgnTxt = $card.find(".amount-bgn").text().trim();
    const allText = $card.text().replace(/\s+/g, " ").trim();
    const price = parsePriceEur(bgnTxt || allText);

    const img =
      $card.find("img").first().attr("data-src") ||
      $card.find("img").first().attr("src") ||
      "";

    // WooCommerce marks sold-out cards with class "outofstock" and a
    // ".wd-product-stock.out-of-stock" line reading "Изчерпан". Fail-open.
    const inStock =
      !$card.hasClass("outofstock") && $card.find(".out-of-stock").length === 0;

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
      in_stock: inStock,
      raw: { source: "drinkstrade", page },
    });
  });
  return out;
}

export async function* listProducts() {
  for (const slug of CATEGORY_SLUGS) {
    for (let page = 1; page <= 80; page++) {
      let batch;
      try {
        batch = await scrapeCategoryPage(slug, page);
      } catch (e) {
        // 404 is expected past the last page on some WP installs
        if (!/404/.test(e.message)) {
          log(`  ${id}/${slug} p${page} failed: ${e.message}`);
        }
        break;
      }
      if (batch.length === 0) break;
      log(`  ${id}/${slug} p${page} → ${batch.length} products`);
      yield* batch;
      if (batch.length < 8) break;
    }
  }
}
