/**
 * One-shot probe: does headless Playwright get past CF challenge for
 * whiskystore.bg and meik98.bg? Prints final HTML title + size and saves
 * a sample to %TEMP%/cf-<site>.html so we can inspect selectors.
 *
 *   node --env-file=.env scripts/scrape/_probe-cf.mjs
 */
import { chromium } from "patchright";
import fs from "node:fs";
import path from "node:path";

const SITES = [
  { id: "whiskystore", url: "https://www.whiskystore.bg/" },
  { id: "meik98",      url: "https://meik98.bg/" },
];

const tmp = process.env.TEMP || "/tmp";

const browser = await chromium.launch({
  headless: false, // CF managed challenge often passes headed but blocks headless
  args: ["--disable-blink-features=AutomationControlled"],
});
try {
  const ctx = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    locale: "bg-BG",
    timezoneId: "Europe/Sofia",
    viewport: { width: 1366, height: 768 },
  });
  // remove webdriver fingerprint
  await ctx.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => undefined });
  });
  for (const site of SITES) {
    const page = await ctx.newPage();
    console.log(`▶ ${site.id}: ${site.url}`);
    try {
      await page.goto(site.url, { waitUntil: "domcontentloaded", timeout: 30000 });
      // Wait up to 15s for the CF challenge to finish; sign of success = page
      // title no longer "Just a moment..." OR a real product link exists.
      const start = Date.now();
      let title = await page.title();
      while (
        Date.now() - start < 45000 &&
        /just a moment|един момент/i.test(title)
      ) {
        await page.waitForTimeout(1500);
        title = await page.title();
      }
      const html = await page.content();
      const out = path.join(tmp, `cf-${site.id}.html`);
      fs.writeFileSync(out, html);
      console.log(`   title="${title}" size=${html.length} → ${out}`);
    } catch (e) {
      console.log(`   ✗ ${e.message}`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
