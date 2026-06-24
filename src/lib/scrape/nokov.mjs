/**
 * Adapter for nokovandson.com (Ноков и Син) — competitor_shops.id = "nokov".
 *
 * Custom Bootstrap-based, server-rendered HTML. Plain fetch works (no gate).
 *
 * Catalog structure (verified 2026-06-22):
 *   - Category LIST pages live at /c/<slug>. The full top-level categories use
 *     Cyrillic slugs (/c/уиски, /c/водка, …) and carry the WHOLE category;
 *     the Latin /alcoholni-napitki/<x> paths are narrow sub-categories (e.g.
 *     /alcoholni-napitki/vodka shows 6 items vs /c/водка's 30), so we sweep
 *     the Cyrillic /c/ slugs for maximum coverage.
 *   - Pagination is an OFFSET: ?page=N where N steps 0, 24, 48, … (page size
 *     24; the first page renders ~35). An out-of-range offset returns 0 cards.
 *
 * Card structure (.product-card = "card product-card card-static"):
 *   - URL:  <a class="card-img-top" href="/alcoholni-napitki/whiskey/.../127">
 *           (relative — prefix BASE).
 *   - NAME: the <img alt> inside that anchor — the cleanest full name WITH
 *           volume, e.g. alt="уиски Paddy Irish Whiskey 700 ml".
 *   - IMG:  the <img src> (absolute cdn.nokovandson.com url).
 *
 *   PRICE (accuracy-critical): the card shows up to THREE prices and we MUST
 *   take the RETAIL single-bottle price, NOT the wholesale "на едро" case price
 *   (data-price / data-single-price) nor the in-store "Цена на място". The
 *   retail price appears, depending on the card variant, as either:
 *     (a) a labelled div: aria-label = "Цена за бутилка" (or "Цена за стъклена
 *         бутилка"), text "€ 14.05" — the non-sale variant; or
 *     (b) on SALE items, the first .text-* element after the struck-through
 *         <del> old price, e.g. "€ 7.39 / 14.45 лв." — this displayed figure
 *         IS the online retail price; or
 *     (c) a plain <span class="text-dark">€ 50.91</span> with no label.
 *   We resolve it by: (1) preferring the labelled bottle price, else (2) the
 *   first € figure in .product-price that is not the <del>, not the wholesale
 *   "на едро" .price-box line, and not the in-store "Цена на място" line.
 *   parsePriceEur takes the € figure (ignoring the дублирано лв.).
 */
import { load } from "cheerio";
import {
  fetchHtml,
  parsePriceEur,
  parseVolumeMl,
  parseAbv,
  log,
} from "./common.mjs";

export const id = "nokov";
export const domain = "nokovandson.com";
export const paceMs = 1500;

const BASE = "https://nokovandson.com";

// Full top-level categories (Cyrillic /c/ slugs). Spirits + wine — the SKUs
// that overlap our whisky-skewed catalog, plus wine for net-new coverage.
const CATEGORY_SLUGS = [
  "уиски",          // whisky
  "водка",          // vodka
  "джин",           // gin
  "ром",            // rum
  "коняк",          // cognac
  "бренди",         // brandy
  "текила",         // tequila
  "ликьор",         // liqueurs
  "вино",           // wine
  "шампанско",      // champagne / sparkling
];

const PAGE_STEP = 24; // pagination is an offset; page size is 24

/** Extract the RETAIL single-bottle price text from a card's .product-price. */
function retailPriceText($, $card) {
  const pp = $card.find(".product-price").first();
  if (!pp.length) return "";

  // 1) Labelled retail bottle price ("Цена за бутилка" / "Цена за стъклена
  //    бутилка"). This is the canonical non-sale retail figure.
  const labelled = pp
    .find("[aria-label]")
    .filter((_, e) => /Цена за.*бутилк/i.test($(e).attr("aria-label") || ""))
    .first();
  if (labelled.length) return labelled.text().trim();

  // 2) Otherwise walk the direct children in document order and take the first
  //    € figure that is NOT the struck-through old price, NOT the wholesale
  //    "на едро" .price-box block, and NOT the in-store "Цена на място" line.
  let found = "";
  pp.children().each((_, e) => {
    if (found) return;
    const $e = $(e);
    if ($e.is("del") || $e.is("br")) return; // pre-sale old price / spacer
    if ($e.hasClass("price-box")) return; // wholesale ("на едро") block
    const lbl = $e.attr("aria-label") || $e.attr("data-bs-original-title") || "";
    if (/на едро|Цена на място/i.test(lbl)) return; // wholesale / in-store
    const txt = $e.text().replace(/\s+/g, " ").trim();
    if (/€\s*\d/.test(txt)) found = txt;
  });
  return found;
}

function scrapeCard($, el, slug) {
  const $card = $(el);
  const anchor = $card.find("a.card-img-top").first();
  const hrefRaw = anchor.attr("href");
  const name = (anchor.find("img").first().attr("alt") || "").replace(/\s+/g, " ").trim();
  if (!hrefRaw || !name) return null;

  const url = hrefRaw.startsWith("http") ? hrefRaw : `${BASE}${hrefRaw}`;
  const price = parsePriceEur(retailPriceText($, $card));

  const imgRaw = anchor.find("img").first().attr("src") || "";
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
    category: slug,
    image,
    raw: { source: "nokov" },
  };
}

async function scrapeCategoryPage(slug, offset) {
  const url = `${BASE}/c/${encodeURIComponent(slug)}?page=${offset}`;
  const html = await fetchHtml(url, { paceMs });
  const $ = load(html);
  const out = [];
  $(".product-card").each((_, el) => {
    const row = scrapeCard($, el, slug);
    if (row) out.push(row);
  });
  return out;
}

export async function* listProducts() {
  const seen = new Set(); // url — guard against pagination looping / repeats
  for (const slug of CATEGORY_SLUGS) {
    for (let offset = 0; offset <= 2000; offset += PAGE_STEP) {
      let batch;
      try {
        batch = await scrapeCategoryPage(slug, offset);
      } catch (e) {
        log(`  ${id}/${slug} @${offset} failed: ${e.message}`);
        break;
      }
      if (batch.length === 0) break; // out-of-range offset → category done
      // Dedupe against everything seen so far AND within this page: a page can
      // list the same product card twice, and two identical (shop_id, url) rows
      // in one upsert batch trip Postgres' "ON CONFLICT ... cannot affect row a
      // second time". Add to `seen` as we go so the in-page duplicate is dropped.
      const fresh = [];
      for (const r of batch) {
        if (seen.has(r.url)) continue;
        seen.add(r.url);
        fresh.push(r);
      }
      if (fresh.length === 0) break; // fully-repeated page → category done
      log(`  ${id}/${slug} @${offset} → ${fresh.length} products`);
      yield* fresh;
    }
  }
}
