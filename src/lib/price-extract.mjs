/**
 * Pull a price + product out of a competitor shop page's HTML. Pure (HTML in,
 * data out) so it is unit-testable without network. Used by the web-search route
 * to read the pages behind organic search results.
 *
 * Order (first hit wins): JSON-LD Product/Offer -> Open Graph / meta price ->
 * a heuristic body scan via parsePriceEur. Prices normalize to EUR (BG shops
 * dual-display since the 2026 euro switch; the EUR figure is canonical).
 */
import * as cheerio from "cheerio";
import { parsePriceEur, parseVolumeMl, BGN_PER_EUR } from "./scrape/common.mjs";

/** A price number + ISO currency -> EUR, rounded to cents. null if unusable. */
function toEur(raw, currency) {
  const n = Number(String(raw).replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return null;
  const eur = (currency ?? "").toUpperCase() === "BGN" ? n / BGN_PER_EUR : n;
  return Math.round(eur * 100) / 100;
}

/** Walk a parsed JSON-LD value (object, array, or @graph) yielding every node. */
function* jsonLdNodes(data) {
  if (Array.isArray(data)) {
    for (const d of data) yield* jsonLdNodes(d);
    return;
  }
  if (data && typeof data === "object") {
    yield data;
    if (Array.isArray(data["@graph"])) for (const d of data["@graph"]) yield* jsonLdNodes(d);
  }
}

function typeIncludes(t, want) {
  if (!t) return false;
  const arr = Array.isArray(t) ? t : [t];
  return arr.some((x) => String(x).toLowerCase() === want);
}

/** A schema.org image value (string, ImageObject, or an array of either) to the
 *  first usable URL string, or null. */
function pickImage(img) {
  if (!img) return null;
  if (typeof img === "string") return img;
  if (Array.isArray(img)) {
    for (const x of img) {
      const u = typeof x === "string" ? x : x?.url;
      if (typeof u === "string" && u) return u;
    }
    return null;
  }
  return typeof img.url === "string" ? img.url : null;
}

/** First JSON-LD Product node with a usable price -> {name, priceEur, image}. */
function fromJsonLd($) {
  for (const el of $('script[type="application/ld+json"]').toArray()) {
    let data;
    try {
      data = JSON.parse($(el).text());
    } catch {
      continue;
    }
    for (const node of jsonLdNodes(data)) {
      if (!typeIncludes(node["@type"], "product")) continue;
      const offerList = Array.isArray(node.offers)
        ? node.offers
        : node.offers
          ? [node.offers]
          : [];
      let priceEur = null;
      for (const offer of offerList) {
        const priceRaw = offer?.price ?? offer?.lowPrice ?? offer?.priceSpecification?.price;
        const cur = offer?.priceCurrency ?? offer?.priceSpecification?.priceCurrency;
        const p = toEur(priceRaw, cur);
        if (p != null) {
          priceEur = p;
          break;
        }
      }
      if (priceEur == null) continue;
      const image = pickImage(node.image);
      const name = typeof node.name === "string" ? node.name : "";
      return { name, priceEur, image: image ?? null };
    }
  }
  return null;
}

function metaContent($, selectors) {
  for (const s of selectors) {
    const v = $(s).attr("content");
    if (v) return v;
  }
  return null;
}

/** Open Graph / microdata price fallback -> priceEur or null. */
function fromMeta($) {
  const amount = metaContent($, [
    'meta[property="product:price:amount"]',
    'meta[property="og:price:amount"]',
    'meta[itemprop="price"]',
  ]);
  if (!amount) return null;
  const currency = metaContent($, [
    'meta[property="product:price:currency"]',
    'meta[property="og:price:currency"]',
    'meta[itemprop="priceCurrency"]',
  ]);
  return toEur(amount, currency);
}

/** Resolve a possibly-relative image URL against the page URL. Absolute URLs
 *  and null pass through unchanged; a parse failure yields the original. */
function absolutize(image, pageUrl) {
  if (typeof image !== "string" || !image) return null;
  try {
    return new URL(image, pageUrl).href;
  } catch {
    return image;
  }
}

export function extractOffer(html, url) {
  const $ = cheerio.load(html);
  const ogTitle = metaContent($, ['meta[property="og:title"]']);
  const ogImage = metaContent($, ['meta[property="og:image"]']);

  const ld = fromJsonLd($);
  let priceEur = ld?.priceEur ?? null;
  if (priceEur == null) priceEur = fromMeta($);
  if (priceEur == null) {
    // Lowest-confidence last resort: scan a bounded slice of the visible body
    // for a EUR/лв price. Everything is labeled "непроверена" downstream.
    const body = $("body").text().replace(/\s+/g, " ").slice(0, 4000);
    priceEur = parsePriceEur(body);
  }
  if (priceEur == null) return null;

  const name = (ld?.name?.trim() || ogTitle || $("title").first().text() || "").trim();
  const image = ld?.image || ogImage || null;
  return { name, priceEur, volumeMl: parseVolumeMl(name), image: absolutize(image, url) };
}
