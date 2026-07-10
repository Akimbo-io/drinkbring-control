/**
 * Adapter for partydrinks.bg.
 *
 * Catalog structure:
 *   - Categories live at /alcohol-drinks/<slug> (whisky, vodka, gin, rom, ...).
 *   - Each category page shows ~15 product cards (.product-card).
 *   - Pagination is ?page=N. Empty page = end of category.
 *
 * Card structure (verified 2026-05-30):
 *   <div class="product-card transition">
 *     <a href="https://partydrinks.bg/alcohol-drinks/whisky/...">
 *       ...
 *       <div class="product-name">Японско уиски Sakurao Single Malt 700ml 50%</div>
 *       ...
 *       € 100.13 (195.83лв.)
 *     </a>
 *   </div>
 *
 * The BGN price appears in plain text inside the card. parsePriceEur() finds
 * "(195.83лв.)" without needing a dedicated selector.
 */
import { load } from "cheerio";
import {
  fetchHtml,
  parsePriceEur,
  parseVolumeMl,
  parseAbv,
  log,
} from "./common.mjs";

export const id = "partydrinks";
export const domain = "partydrinks.bg";
export const paceMs = 1500;

// Categories list — sweep all alcohol subcategories. We avoid food / mixer
// categories that have no overlap with our whisky-skewed catalog.
const CATEGORY_SLUGS = [
  "whisky",
  "vodka",
  "gin",
  "rom",
  "cognac-brandy",
  "tequila",
  "aniseed-drinks",
  "liqueurs",
  "aperitives",
  "champagne",
  "wines",
];

const BASE = "https://partydrinks.bg/alcohol-drinks";

/** Scrape one page of a category. Returns array of product records. */
async function scrapeCategoryPage(slug, page) {
  const url = page === 1 ? `${BASE}/${slug}` : `${BASE}/${slug}?page=${page}`;
  const html = await fetchHtml(url);
  const $ = load(html);
  const out = [];
  $(".product-card").each((_, el) => {
    const $card = $(el);
    const name = $card.find(".product-name").first().text().trim();
    const allText = $card.text().replace(/\s+/g, " ").trim();
    const href = $card.find("a").first().attr("href");
    const img = $card.find("img").first().attr("src");
    const price = parsePriceEur(allText);
    if (!name || !href) return;
    // partydrinks overlays sold-out cards with <div class="image out-of-stock-image">.
    // The card still shows a price. Fail-open: only false when the overlay exists.
    const inStock = $card.find(".out-of-stock-image").length === 0;
    out.push({
      shop_id: id,
      url: href.startsWith("http") ? href : `https://${domain}${href}`,
      name,
      price: price != null ? String(price) : "",
      currency: "EUR",
      volume_ml: parseVolumeMl(name) ?? "",
      abv: parseAbv(name) ?? "",
      brand: "",
      category: slug,
      image: img ?? "",
      in_stock: inStock,
      raw: { source: "partydrinks", page },
    });
  });
  return out;
}

export async function* listProducts() {
  for (const slug of CATEGORY_SLUGS) {
    for (let page = 1; page <= 50; page++) {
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
      // Most categories cap out within a few pages — if a page returns less
      // than full, we're at the end.
      if (batch.length < 10) break;
    }
  }
}
