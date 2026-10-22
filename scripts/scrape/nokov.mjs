/**
 * Adapter for nokovandson.com (Ноков и Син) — competitor_shops.id = "nokov".
 *
 * Custom Bootstrap-based, server-rendered HTML. Plain fetch works (no gate).
 *
 * Catalog structure (verified 2026-06-22, re-verified 2026-10-22):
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
 * PRICE — why Nokov was retired (db/053) and how this adapter avoids it.
 *   Ноков и Син is a wholesaler as well as a shop. Many products carry TWO
 *   per-bottle prices:
 *     - the RETAIL single-bottle price ("Цена за бутилка" / "Базова цена" on
 *       the product page; the cart button's data-single-price). This is what a
 *       normal customer pays for ONE bottle — the only figure comparable to
 *       ours.
 *     - the WHOLESALE "на едро" per-bottle price ("Цена за 1 бр. на едро: N бр.
 *       в Кашон"; the cart button's data-price when data-pricetype="pack"). It
 *       is a per-bottle figure but only applies when the whole carton of N
 *       bottles is bought. The product page HEADLINES this carton rate as the
 *       price ("Изгоден пакет -10%", base price struck through) — so a Nokov
 *       "per bottle" price you see when you open the link is really the carton
 *       rate, ~10-20% below what one bottle costs. Recording or comparing that
 *       figure makes Nokov look artificially cheapest and poisons lowest/avg/
 *       rank and the price suggestions (Frina, 2026-08-03).
 *   The old adapter found the retail figure by walking the price block's TEXT
 *   (labels, order of elements, skipping .price-box). That is fragile: the
 *   card shows the retail and carton rates as near-identical "€ X.XX" lines
 *   and their order/labels vary by card variant. It also kept no record of
 *   the carton rate, so a wrong pick could not be detected or audited.
 *
 *   Now the price is read STRUCTURALLY from the shop's own cart button:
 *     data-pricetype="pack"   → retail = data-single-price, carton rate = data-price
 *     data-pricetype="single" → retail = data-price (no carton rate exists)
 *   and cross-checked against the displayed retail line. The displayed line
 *   wins only for a legitimate sale price that differs from the attributes,
 *   and NEVER when it equals the carton rate. A pack-priced card with no
 *   single-bottle price is recorded WITHOUT a price (not comparable) instead of
 *   leaking the carton rate. The carton details (pack_qty, pack_unit_price,
 *   carton_price) are kept in `raw` so any future dispute is auditable.
 *   The in-store "Цена на място" is ignored throughout.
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

/** "31.89" → 31.89; anything unparseable / non-positive → null. */
function num(v) {
  if (v == null || v === "") return null;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

/** Text of an element without its icon <img> children, whitespace-collapsed. */
function ownText($, e) {
  return $(e).clone().children("img").remove().end().text().replace(/\s+/g, " ").trim();
}

/** The displayed RETAIL single-bottle price text from a card's .product-price
 *  (text-based cross-check; the cart-button attributes are the primary source). */
function retailPriceText($, $card) {
  const pp = $card.find(".product-price").first();
  if (!pp.length) return "";

  // 1) Labelled retail bottle price ("Цена за бутилка" / "Цена за стъклена
  //    бутилка"). Anchored so a wholesale label can never match.
  const labelled = pp
    .find("[aria-label]")
    .filter((_, e) => /^Цена за (?:стъклена )?бутилка/i.test($(e).attr("aria-label") || ""))
    .first();
  if (labelled.length) return ownText($, labelled);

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
    if (/на едро|Кашон|Цена на място/i.test(lbl)) return; // wholesale / in-store
    const txt = ownText($, e);
    if (/€\s*\d/.test(txt)) found = txt;
  });
  return found;
}

/** Wholesale carton info from the "Цена за 1 бр. на едро: N бр. в Кашон" line. */
function packInfo($, $card) {
  const el = $card
    .find(".product-price [aria-label]")
    .filter((_, e) => /на едро/i.test($(e).attr("aria-label") || ""))
    .first();
  if (!el.length) return { qty: null, unitPrice: null };
  const m = (el.attr("aria-label") || "").match(/(\d+)\s*бр\.?\s*в\s*Кашон/i);
  return {
    qty: m ? Number(m[1]) : null,
    unitPrice: parsePriceEur(ownText($, el)),
  };
}

/**
 * Resolve a card's comparable price: the RETAIL price of ONE bottle.
 * Returns { price, ...audit fields for raw }.
 */
export function resolveCardPrice($, $card) {
  const btn = $card.find("[data-price]").first();
  // HTML parsing lowercases attribute names: data-priceType → data-pricetype.
  const priceType = (btn.attr("data-pricetype") || "").toLowerCase() || null;
  const dataPrice = num(btn.attr("data-price"));
  const dataSingle = num(btn.attr("data-single-price"));
  const pack = packInfo($, $card);

  // Carton (wholesale) per-bottle rate — must never be recorded as the price.
  const packUnitPrice = priceType === "pack" ? (dataPrice ?? pack.unitPrice) : pack.unitPrice;
  // Retail single-bottle price from the cart button.
  const attrRetail = priceType === "pack" ? dataSingle : dataPrice;
  const shown = parsePriceEur(retailPriceText($, $card));

  let price = attrRetail;
  let source = "attr";
  if (price == null && shown != null && shown !== packUnitPrice) {
    price = shown; // no usable attributes → displayed retail line
    source = "text";
  } else if (
    price != null &&
    shown != null &&
    Math.abs(shown - price) > 0.01 &&
    shown !== packUnitPrice
  ) {
    // Displayed retail differs from the attribute (e.g. a sale price) and is
    // not the carton rate → trust what the customer actually sees.
    price = shown;
    source = "text-over-attr";
  }
  // Both text branches above refuse a figure equal to the carton rate, and
  // data-single-price is the retail price by definition (it may legitimately
  // EQUAL the carton rate when there is no bulk discount). A pack-priced card
  // with no single-bottle price at all is not comparable → no price.
  if (price == null) source = priceType === "pack" ? "carton-only" : "none";

  return {
    price,
    audit: {
      price_source: source,
      price_type: priceType,
      ...(pack.qty != null ? { pack_qty: pack.qty } : {}),
      ...(packUnitPrice != null ? { pack_unit_price: packUnitPrice } : {}),
      ...(packUnitPrice != null && pack.qty != null
        ? { carton_price: Math.round(packUnitPrice * pack.qty * 100) / 100 }
        : {}),
    },
  };
}

/** Nokov names END with the bottle size ("… 700 ml"); prefer that over the
 *  first ml figure, which can be an add-on ("Gift Box With 0.05ml … 700 ml"
 *  would otherwise read as 5 ml). */
function bottleVolumeMl(name) {
  const tail = name.match(/(\d{2,5})\s*(?:ml|мл)\s*$/i);
  if (tail) return Number(tail[1]);
  return parseVolumeMl(name);
}

function scrapeCard($, el, slug) {
  const $card = $(el);
  const anchor = $card.find("a.card-img-top").first();
  const hrefRaw = anchor.attr("href");
  const name = (anchor.find("img").first().attr("alt") || "").replace(/\s+/g, " ").trim();
  if (!hrefRaw || !name) return null;

  const url = hrefRaw.startsWith("http") ? hrefRaw : `${BASE}${hrefRaw}`;
  const { price, audit } = resolveCardPrice($, $card);

  const imgRaw = anchor.find("img").first().attr("src") || "";
  const image = imgRaw && !imgRaw.startsWith("http") ? `${BASE}${imgRaw}` : imgRaw;

  return {
    shop_id: id,
    url,
    name,
    price: price != null ? String(price) : "",
    currency: "EUR",
    volume_ml: bottleVolumeMl(name) ?? "",
    abv: parseAbv(name) ?? "",
    brand: "",
    category: slug,
    image,
    raw: { source: "nokov", ...audit },
  };
}

/** Parse one category-page HTML into rows (exported for local verification). */
export function parseCategoryHtml(html, slug = "") {
  const $ = load(html);
  const out = [];
  $(".product-card").each((_, el) => {
    const row = scrapeCard($, el, slug);
    if (row) out.push(row);
  });
  return out;
}

async function scrapeCategoryPage(slug, offset) {
  const url = `${BASE}/c/${encodeURIComponent(slug)}?page=${offset}`;
  const html = await fetchHtml(url, { paceMs });
  return parseCategoryHtml(html, slug);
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
