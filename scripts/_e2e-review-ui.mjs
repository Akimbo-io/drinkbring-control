/**
 * Visual e2e of /catalog/review on a given port: login, upload a sheet,
 * screenshot the review ledger (КОД column, category selects, dup badges).
 *
 *   node --env-file=.env scripts/_e2e-review-ui.mjs [port] [file]
 */
import { chromium } from "playwright";
import fs from "node:fs";

const PORT = process.argv[2] ?? "3017";
const FILE = process.argv[3] ?? "C:/Users/babas/Downloads/Оферта Вино.xlsx";
const BASE = `http://localhost:${PORT}`;
const OUT = new URL("../.uiverify", import.meta.url).pathname.replace(/^\/(\w):/, "$1:");
fs.mkdirSync(OUT, { recursive: true });

const EMAIL = process.env.DEV_LOGIN_EMAIL;
const PASS = process.env.DEV_LOGIN_PASSWORD;
if (!EMAIL || !PASS) {
  console.error("missing DEV_LOGIN creds");
  process.exit(1);
}

const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 1500, height: 1000 } })).newPage();

try {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 25000 });
  console.log("logged in");

  await page.goto(`${BASE}/catalog`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('input[accept=".xls,.xlsx"]', { timeout: 15000 });
  await page.setInputFiles('input[accept=".xls,.xlsx"]', FILE);
  await page.waitForURL("**/catalog/review", { timeout: 30000 });
  await page.waitForSelector("text=Наименование", { timeout: 15000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/review-top.png` });
  console.log(`screenshot → ${OUT}/review-top.png`);

  // Pull the first rows' КОД + selected category + badge text for assertion.
  const rows = await page.evaluate(() => {
    const trs = [...document.querySelectorAll("tbody tr")].slice(0, 8);
    return trs
      .map((tr) => {
        const name = tr.querySelector("td:nth-child(2) input")?.value ?? "";
        const sku = tr.querySelector("td:nth-child(3) input")?.value ?? "";
        const cat = tr.querySelector("td:nth-child(4) select")
          ? tr.querySelector("td:nth-child(4) select option:checked")?.textContent?.trim()
          : (tr.querySelector("td:nth-child(4) button")?.textContent?.trim() ?? "");
        const badge = tr.querySelector("td:nth-child(2) span[title]")?.textContent?.trim() ?? "";
        return name ? { name: name.slice(0, 40), sku, cat, badge } : null;
      })
      .filter(Boolean);
  });
  console.table(rows);
} catch (e) {
  console.error("ERROR:", e.message);
  await page.screenshot({ path: `${OUT}/error.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}
