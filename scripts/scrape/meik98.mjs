/**
 * Adapter for meik98.bg.
 *
 * Cloudflare-protected (managed challenge + Turnstile). Requires a captured
 * CF state file at .cf-state/meik98.json. Run:
 *
 *   node scripts/capture-cf-state.mjs meik98
 *
 * once. Selectors below are speculative until first successful run.
 */
import { load } from "cheerio";
import {
  hasStoredState,
  openSession,
  waitForPastChallenge,
  saveState,
} from "./cf-browser.mjs";
import { parsePriceBgn, parseVolumeMl, parseAbv, log } from "./common.mjs";

export const id = "meik98";
export const domain = "meik98.bg";
export const paceMs = 3000;
export const requiresState = true;

const BASE = "https://meik98.bg";

// Speculative — confirm after first successful capture.
const CATEGORY_PATHS = [
  "/whisky",
  "/vodka",
  "/gin",
  "/rum",
  "/brandy-cognac",
  "/tequila",
  "/liqueur",
];

function parseListing(html) {
  const $ = load(html);
  // Generic ecommerce probes
  const sel = [
    ".product-layout",
    ".product-thumb",
    ".product-card",
    ".product-item",
    "[data-product-id]",
    "article.product",
  ].find((s) => $(s).length > 0);
  if (!sel) return [];
  const out = [];
  $(sel).each((_, el) => {
    const $card = $(el);
    const name =
      $card.find(".name a, h4 a, .product-name, .title a, h3 a").first().text().trim();
    const href =
      $card.find(".name a, h4 a, .product-name a, .title a, h3 a, a.product-link, a")
        .first()
        .attr("href");
    if (!name || !href) return;
    const url = href.startsWith("http") ? href : `${BASE}${href.startsWith("/") ? "" : "/"}${href}`;
    const allText = $card.text().replace(/\s+/g, " ").trim();
    const price = parsePriceBgn(allText);
    const img =
      $card.find("img").first().attr("data-src") ||
      $card.find("img").first().attr("src") ||
      "";
    out.push({
      shop_id: id,
      url,
      name,
      price: price != null ? String(price) : "",
      currency: "BGN",
      volume_ml: parseVolumeMl(name) ?? "",
      abv: parseAbv(name) ?? "",
      brand: "",
      category: "",
      image: img,
      raw: { source: "meik98" },
    });
  });
  return out;
}

export async function* listProducts() {
  if (!hasStoredState(id)) {
    log(`  ${id}: no CF state — skip (run scripts/capture-cf-state.mjs ${id})`);
    return;
  }
  const { browser, context, page } = await openSession(id, { headless: true });
  try {
    for (const cat of CATEGORY_PATHS) {
      try {
        await page.goto(`${BASE}${cat}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
      } catch (e) {
        log(`  ${id}${cat}: nav fail ${e.message}`);
        continue;
      }
      const ok = await waitForPastChallenge(page);
      if (!ok) {
        log(`  ${id}: CF challenge renewed — re-run scripts/capture-cf-state.mjs ${id}`);
        break;
      }
      const html = await page.content();
      const batch = parseListing(html);
      if (batch.length === 0) {
        log(`  ${id}${cat}: 0 products (selector miss or empty category)`);
        continue;
      }
      log(`  ${id}${cat}: ${batch.length} products`);
      yield* batch;
      await page.waitForTimeout(900);
    }
    await saveState(context, id);
  } finally {
    await browser.close();
  }
}
