/**
 * Adapter for whiskystore.bg.
 *
 * Platform: CloudCart (the same engine as our own drinkbring.com). A plain
 * HTTPS fetch works now — there is NO Cloudflare challenge and NO browser is
 * needed. This file REPLACES the old Playwright/CF-state adapter.
 *
 * Technique (mirrors src/lib/scrape/drinkbring-discounts.mjs): every CloudCart
 * category page embeds one JSON object per product, each introduced by
 * `"type":"product"`. For whiskystore each object carries, in order:
 *
 *   "type":"product","id":17173,"parameter_id":...,"name":"Уиски ... 0.7л",
 *   "category":"...","category_path":"...","brand":"GlenAllachie",
 *   "brand_details":{...,"url":"https:\/\/whiskystore.bg\/vendor\/glenallachie"},
 *   "brand_image":"...","sku":"...","barcode":"","digital":"no",
 *   "url":"https:\/\/whiskystore.bg\/product\/...",   <- the PRODUCT url
 *   ...,"image_url":"https:\/\/whiskystore.bg\/cdn\/img\/products\/17173\/...",
 *   ...,"price":83.9,"discount_price":"","currency":"EUR",...
 *
 * Gotchas handled here:
 *   - Slashes are escaped as `https:\/\/…` — we un-escape \/ → /.
 *   - The FIRST `"url"` in a chunk is the brand/vendor url, not the product
 *     url. The product url is the one that follows `"digital":"...",` (i.e.
 *     the /product/ path), so we anchor on that.
 *   - discount_price is `""` when there is no promotion, or a number when on
 *     sale. EFFECTIVE retail price = discount_price when it's a real promotion
 *     (0 < discount_price < price), else price.
 *
 * Coverage: we read the category sitemap and keep only beverage categories,
 * skipping barware / accessories / food / decor by slug substring.
 */
import { fetchHtml, parsePriceEur, parseVolumeMl, parseAbv, log } from "./common.mjs";

export const id = "whiskystore";
export const domain = "whiskystore.bg";
// CloudCart on Cloudflare handles a brisk pace fine (our own drinkbring sweep
// uses 150ms). 400ms ≈ 2.5 req/s keeps the ~3k-product sweep inside the cron's
// 300s budget while staying polite.
export const paceMs = 400;

const BASE = "https://whiskystore.bg";

// A full whiskystore category page holds 15 product objects; fewer ⇒ last page.
const PAGE_FULL = 15;
const MAX_PAGES = 25; // safety cap per category

// Skip non-beverage categories by slug substring (barware / accessories /
// food / decor / gift-wrap / coffee-tea). Everything else (wine, whisky,
// vodka, gin, rum, cognac, brandy, rakia, tequila, liqueur, vermut,
// champagne, beer, sake, grappa, armagnac, ...) is KEPT.
const SKIP_SUBSTRINGS = [
  "sheykari",
  "bar-",
  "chukcheta",
  "slamki",
  "belachki",
  "presi",
  "izstiskvachki",
  "domashen-bar",
  "djobni",
  "drinking-games",
  "gravir",
  "za-kafe",
  "za-chay",
  "frape",
  "gurme",
  "kafe",
  "chay",
  "komplekti",
  "keramichni-butilki", // decorative ceramic bottles
  "aksesoar",
  // additional clearly-non-beverage slugs present in the sitemap
  "siropi",
  "biteri",
  "plodovi-pyureta",
  "servirane",
  "markeri",
  "mini-barove",
  "aeratori",
  "nakraynici",
  "podlojki",
  "prasteni",
  "rezachki",
  "dekanteri",
  "baklici",
  "kokteylni-susheni",
  "tapi",
  "vakuum",
  "dekorativni-bachvi",
  "kutii-za-vino",
  "pushach",
  "stoyki",
  "tirbushoni",
  "ohladiteli",
  "chashi",
  "shokolad",
  "podarach",
  "podaraci",
  "podarak",
  "pozdravitelni",
  "vaucheri",
  "knigi",
  "kartichki",
  "napitki-za-kokteyli", // cocktail mixers, not retail spirits
  "kokteyli",
];

function skipCategory(slug) {
  return SKIP_SUBSTRINGS.some((s) => slug.includes(s));
}

/** All /category/<slug> slugs from the storefront category sitemap. */
export async function listCategorySlugs() {
  const xml = await fetchHtml(`${BASE}/sitemap/category/1.xml`, { paceMs: 400 });
  const slugs = [...xml.matchAll(/<loc>https:\/\/whiskystore\.bg\/category\/([^<]+)<\/loc>/g)].map(
    (m) => m[1],
  );
  return [...new Set(slugs)];
}

const unescapeSlashes = (s) => (s ? s.replace(/\\\//g, "/") : s);

/**
 * Parse one category page's embedded product JSON into adapter rows.
 * Each product object is introduced by `"type":"product"`; within its chunk we
 * regex out id / name / product-url / image / price / discount_price.
 */
export function parseProducts(html, slug) {
  const out = [];
  for (const chunk of html.split('"type":"product"')) {
    const idM = chunk.match(/^,"id":(\d+)/);
    if (!idM) continue; // first split fragment is page preamble
    const cloudcartId = Number(idM[1]);

    const nameM = chunk.match(/"name":"((?:[^"\\]|\\.)*)"/);
    const name = nameM ? JSON.parse(`"${nameM[1]}"`) : "";
    if (!name) continue;

    // Product url: the one following `"digital":"...",` (NOT the brand url,
    // which is the first "url" in the chunk). Anchor on the /product/ path.
    let url = "";
    const prodUrlM = chunk.match(/"digital":"[^"]*","url":"((?:[^"\\]|\\.)*)"/);
    if (prodUrlM) {
      url = unescapeSlashes(prodUrlM[1]);
    } else {
      // Fallback: the first /product/ url anywhere in the chunk.
      const anyProd = chunk.match(/"url":"(https:\\?\/\\?\/whiskystore\.bg\\?\/product\\?\/[^"]*)"/);
      if (anyProd) url = unescapeSlashes(anyProd[1]);
    }
    if (!url) continue;

    const priceM = chunk.match(/"price":([\d.]+),"discount_price":("[^"]*"|[\d.]+),"currency"/);
    if (!priceM) continue;
    const price = Number(priceM[1]);
    const rawDp = priceM[2].replace(/"/g, "");
    const dp = rawDp === "" ? null : Number(rawDp);
    // EFFECTIVE retail price = discount_price when it's a genuine promotion.
    const effective =
      dp != null && Number.isFinite(dp) && dp > 0 && dp < price ? dp : price;
    if (!Number.isFinite(effective) || effective <= 0) continue;

    const imgM = chunk.match(/"image_url":"((?:[^"\\]|\\.)*)"/);
    const image = imgM ? unescapeSlashes(imgM[1]) : "";

    const brandM = chunk.match(/"brand":"((?:[^"\\]|\\.)*)"/);
    const brand = brandM ? JSON.parse(`"${brandM[1]}"`) : "";

    out.push({
      shop_id: id,
      url,
      name,
      // Keep 2-decimal EUR string. parsePriceEur isn't needed (JSON is numeric
      // EUR already) but we normalize rounding to match the other adapters.
      price: String(Math.round(effective * 100) / 100),
      currency: "EUR",
      volume_ml: parseVolumeMl(name) ?? "",
      abv: parseAbv(name) ?? "",
      brand: brand || "",
      category: slug,
      image,
      raw: { source: "whiskystore", cloudcart_id: cloudcartId },
    });
  }
  return out;
}

export async function* listProducts() {
  let slugs;
  try {
    slugs = await listCategorySlugs();
  } catch (e) {
    log(`  ${id}: sitemap failed: ${e.message}`);
    return;
  }
  const kept = slugs.filter((s) => !skipCategory(s));
  log(`  ${id}: ${slugs.length} categories, ${kept.length} kept (beverages)`);

  const seen = new Set(); // global url guard — products recur across categories

  for (const slug of kept) {
    const seenHere = new Set(); // pagination loop guard (page ignores ?page → loops to p1)
    for (let page = 1; page <= MAX_PAGES; page++) {
      const url = page === 1 ? `${BASE}/category/${slug}` : `${BASE}/category/${slug}?page=${page}`;
      let html;
      try {
        html = await fetchHtml(url, { paceMs });
      } catch (e) {
        if (page === 1) log(`  ${id}/${slug} p${page} failed: ${e.message}`);
        break; // a failed/404 page ends this category
      }
      const rows = parseProducts(html, slug);
      if (rows.length === 0) break; // empty page ⇒ past the last page

      const freshHere = rows.filter((r) => !seenHere.has(r.url));
      if (freshHere.length === 0) break; // repeated page ⇒ pagination looping
      for (const r of rows) seenHere.add(r.url);

      const fresh = freshHere.filter((r) => !seen.has(r.url));
      for (const r of fresh) seen.add(r.url);
      if (fresh.length) {
        log(`  ${id}/${slug} p${page} → ${fresh.length} products`);
        yield* fresh;
      }
      if (rows.length < PAGE_FULL) break; // short page ⇒ last page
    }
  }
}
