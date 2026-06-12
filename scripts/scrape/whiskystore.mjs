/**
 * Adapter for whiskystore.bg.
 *
 * Cloudflare-protected (managed challenge + Turnstile). Requires a captured
 * CF state file at .cf-state/whiskystore.json. Run:
 *
 *   node scripts/capture-cf-state.mjs whiskystore
 *
 * once, then this adapter reuses the cleared session via Playwright. State
 * typically lasts hours to a day before CF asks for a fresh challenge.
 *
 * The exact category URLs and DOM selectors here are discovered at first
 * run — the adapter is structurally correct but the selectors will need
 * confirmation after the first successful state capture (which requires
 * Frina or you to sit through the challenge once).
 *
 * Marked SKIP_IF_NO_STATE — `scrape-competitors.mjs` should silently skip
 * this adapter when state is missing, rather than fail the whole run.
 */
import { load } from "cheerio";
import {
  hasStoredState,
  openSession,
  waitForPastChallenge,
  saveState,
} from "./cf-browser.mjs";
import { parsePriceEur, parseVolumeMl, parseAbv, log } from "./common.mjs";

export const id = "whiskystore";
export const domain = "www.whiskystore.bg";
export const paceMs = 3000;
export const requiresState = true;

const BASE = "https://www.whiskystore.bg";

// Categories — discovered from the homepage nav once a session is captured.
// Whiskystore is a OpenCart-style shop; categories live at /index.php?route=
// product/category&path=... — actual numeric paths confirmed at first run.
const CATEGORY_PATHS = [
  "/whisky",
  "/vodka",
  "/gin",
  "/rum",
  "/cognac-brandy",
  "/tequila-mezcal",
  "/liqueurs",
];

function pickSelector($, candidates) {
  for (const sel of candidates) {
    if ($(sel).length > 0) return sel;
  }
  return null;
}

/**
 * Extract product cards from arbitrary listing HTML. We try several common
 * OpenCart / generic e-commerce shapes since we don't know yet which the
 * site uses — first successful selector wins per session.
 */
function parseListing(html) {
  const $ = load(html);
  const cardSel = pickSelector($, [
    ".product-layout",
    ".product-thumb",
    ".product-card",
    ".product-item",
    "[data-product-id]",
  ]);
  if (!cardSel) return [];
  const out = [];
  $(cardSel).each((_, el) => {
    const $card = $(el);
    const name =
      $card.find(".name a, h4 a, .product-name, .title a").first().text().trim();
    const href =
      $card.find(".name a, h4 a, .product-name a, .title a, a.product-link, a")
        .first()
        .attr("href");
    if (!name || !href) return;
    const url = href.startsWith("http") ? href : `${BASE}${href.startsWith("/") ? "" : "/"}${href}`;
    const allText = $card.text().replace(/\s+/g, " ").trim();
    const price = parsePriceEur(allText);
    const img =
      $card.find("img").first().attr("data-src") ||
      $card.find("img").first().attr("src") ||
      "";
    out.push({
      shop_id: id,
      url,
      name,
      price: price != null ? String(price) : "",
      currency: "EUR",
      volume_ml: parseVolumeMl(name) ?? "",
      abv: parseAbv(name) ?? "",
      brand: "",
      category: "",
      image: img,
      raw: { source: "whiskystore" },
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
      await page.waitForTimeout(900); // mimic human pace
    }
    await saveState(context, id); // refresh persisted cookies
  } finally {
    await browser.close();
  }
}
