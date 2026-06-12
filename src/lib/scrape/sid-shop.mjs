/**
 * Adapter for sid-shop.com.
 *
 * Magento storefront.
 *   - Categories: /alkoholni-napitki/<slug>?p=N
 *   - Cards: .product-item (30 per page)
 *   - Name + URL: a.product-item-name[href]
 *   - Volume: .product-volume → "0.7 л." (handy — many of their titles drop ml)
 *   - Price: card-level text has "26,06 € /50,97 лв." — parsePriceEur handles
 *   - Image: .product-image-photo[src]
 *   - Pagination: ?p=N, stops returning .product-item past the end
 *
 * Catalog as of 2026-05-30 (whisky alone): 1318 items.
 */
import { load } from "cheerio";
import {
  fetchHtml,
  parsePriceEur,
  parseVolumeMl,
  parseAbv,
  log,
} from "./common.mjs";

export const id = "sid"; // matches competitor_shops.id (db/002)
export const domain = "www.sid-shop.com";
export const paceMs = 1800;

const BASE = "https://www.sid-shop.com";

// Top-level subcategories. The site has fine-grained sub-trees (e.g.
// scotland-whiskey/singal-malts) but each top-level page paginates over
// everything in the tree, so we don't need to drill down.
// Verified live 2026-05-30 against sid-shop.com. Slugs are quirky:
// dzhin not djin, brendi-konyak not konyak-i-brendi, tekila-meskal not tekila,
// likyor not likyori, anasonovi not anasonovi-napitki.
const CATEGORY_PATHS = [
  "/alkoholni-napitki/uiski",
  "/alkoholni-napitki/vodka",
  "/alkoholni-napitki/dzhin",
  "/alkoholni-napitki/rom",
  "/alkoholni-napitki/brendi-konyak",
  "/alkoholni-napitki/tekila-meskal",
  "/alkoholni-napitki/likyor",
  "/alkoholni-napitki/anasonovi",
  "/alkoholni-napitki/rakiya",
];

/** Parse "0.7 л." / "700 мл." / "1 л." → ml. */
function parseSidVolume(text) {
  if (!text) return null;
  const t = text.trim().toLowerCase().replace(",", ".");
  let m = t.match(/(\d{2,4})\s*мл/);
  if (m) return Number(m[1]);
  m = t.match(/(\d+(?:\.\d+)?)\s*л/);
  if (m) {
    const n = Number(m[1]);
    return Number.isFinite(n) ? Math.round(n * 1000) : null;
  }
  return null;
}

async function scrapeCategoryPage(path, page) {
  const url = page === 1 ? `${BASE}${path}` : `${BASE}${path}?p=${page}`;
  const html = await fetchHtml(url);
  const $ = load(html);
  const out = [];
  $(".product-item").each((_, el) => {
    const $card = $(el);
    const $name = $card.find("a.product-item-name").first();
    const name = $name.text().trim();
    const href = $name.attr("href");
    if (!name || !href) return;

    const volumeTxt = $card.find(".product-volume").first().text().trim();
    const volumeMl = parseSidVolume(volumeTxt) ?? parseVolumeMl(name);

    // Strip inline <style>/<script> so price parser doesn't see them.
    $card.find("script,style").remove();
    const allText = $card.text().replace(/\s+/g, " ").trim();
    const price = parsePriceEur(allText);

    const img =
      $card.find(".product-image-photo").first().attr("src") ||
      $card.find("img").first().attr("src") ||
      "";

    out.push({
      shop_id: id,
      url: href.startsWith("http") ? href : `${BASE}${href}`,
      name,
      price: price != null ? String(price) : "",
      currency: "EUR",
      volume_ml: volumeMl ?? "",
      abv: parseAbv(name) ?? "",
      brand: "",
      category: path.split("/").pop() || "",
      image: img,
      raw: { source: "sid-shop", page, volume_txt: volumeTxt },
    });
  });
  return out;
}

export async function* listProducts() {
  for (const path of CATEGORY_PATHS) {
    for (let page = 1; page <= 60; page++) {
      let batch;
      try {
        batch = await scrapeCategoryPage(path, page);
      } catch (e) {
        log(`  ${id}${path} p${page} failed: ${e.message}`);
        break;
      }
      if (batch.length === 0) break;
      log(`  ${id}${path} p${page} → ${batch.length} products`);
      yield* batch;
      if (batch.length < 20) break;
    }
  }
}
