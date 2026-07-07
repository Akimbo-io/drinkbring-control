/**
 * Visual check of the mode-chip affordance fix: login, click the sidebar
 * Режим chip, assert it lands on /settings#mode with the card highlighted.
 *
 *   node --env-file=.env scripts/_e2e-mode-chip.mjs [port]
 */
import { chromium } from "playwright";
import fs from "node:fs";

const PORT = process.argv[2] ?? "3019";
const BASE = `http://localhost:${PORT}`;
const OUT = new URL("../.uiverify", import.meta.url).pathname.replace(/^\/(\w):/, "$1:");
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 1500, height: 950 } })).newPage();

try {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1200); // let hydration attach before interacting
  await page.fill("#email", process.env.DEV_LOGIN_EMAIL);
  await page.fill("#password", process.env.DEV_LOGIN_PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 25000 });

  // The chip now carries the hint line and links to /settings#mode.
  const chip = page.locator('a[href="/settings#mode"]').first();
  const hint = await chip.textContent();
  console.log("chip text:", JSON.stringify(hint?.replace(/\s+/g, " ").trim()));
  await page.screenshot({ path: `${OUT}/chip-before.png` });

  await chip.click();
  await page.waitForURL("**/settings#mode", { timeout: 15000 });
  await page.waitForTimeout(900);
  const onCard = await page.evaluate(() => {
    const el = document.getElementById("mode");
    if (!el) return { found: false };
    const r = el.getBoundingClientRect();
    return { found: true, inView: r.top >= 0 && r.top < window.innerHeight, target: location.hash === "#mode" };
  });
  console.log("mode card:", JSON.stringify(onCard));
  await page.screenshot({ path: `${OUT}/settings-mode-anchor.png` });
  console.log(onCard.found && onCard.inView ? "AFFORDANCE OK" : "PROBLEM — check screenshots");
} catch (e) {
  console.error("ERROR:", e.message);
  await page.screenshot({ path: `${OUT}/error.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}
