/**
 * Visual verification of the /catalog/review flow against the running dev server.
 * Reads DEV_LOGIN creds from env (run with --env-file=.env) so secrets never print.
 * Does NOT click "Потвърди и създай" — no CloudCart writes.
 *
 * Run: node --env-file=.env scripts/verify-ui.mjs
 */
import { chromium } from "playwright";
import fs from "node:fs";

const EMAIL = process.env.DEV_LOGIN_EMAIL;
const PASS = process.env.DEV_LOGIN_PASSWORD;
const FILE = "C:/Users/babas/Downloads/TEST-3-продукта.xls";
const BASE = "http://localhost:3000";
const OUT = "C:/Users/babas/OneDrive/Documents/Coding/Alcohol/.uiverify";
fs.mkdirSync(OUT, { recursive: true });

if (!EMAIL || !PASS) {
  console.error("Missing DEV_LOGIN_EMAIL / DEV_LOGIN_PASSWORD in .env");
  process.exit(1);
}

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const log = (m) => console.log(m);

try {
  // 1. Login
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 25000 }).catch(() => {});
  if (page.url().includes("/login")) {
    const err = await page.locator('p[role="alert"]').first().textContent().catch(() => "");
    log("LOGIN FAILED: " + (err || "(no error text)"));
    await page.screenshot({ path: `${OUT}/login-fail.png` });
    await browser.close();
    process.exit(1);
  }
  log("logged in, at " + page.url());

  // 2. Catalog → upload the test file
  await page.goto(`${BASE}/catalog`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('input[accept=".xls,.xlsx"]', { timeout: 15000 });
  await page.setInputFiles('input[accept=".xls,.xlsx"]', FILE);
  await page.waitForURL("**/catalog/review", { timeout: 25000 });
  await page.waitForSelector("text=Наименование", { timeout: 15000 });
  await page.waitForTimeout(900);
  // First row should be auto-expanded, showing the panel + a Генерирай button.
  await page.screenshot({ path: `${OUT}/1-review-autoopen.png`, fullPage: true });
  log("review page captured (first row auto-open)");

  // 3. Generate the description for the first product (empty-state AI button)
  await page.locator('button:has-text("Генерирай с AI")').first().click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/2-generating.png`, fullPage: true });
  log("generating captured");

  await page
    .waitForFunction(
      () => {
        const ta = document.querySelector("textarea");
        return !!ta && !!ta.value && ta.value.length > 40;
      },
      { timeout: 70000 },
    )
    .then(() => log("description filled"))
    .catch(() => log("description did NOT fill within timeout"));
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/3-description.png`, fullPage: true });
  log("description captured");

  // 4. Toggle-expand the second product to confirm rows open on click
  await page.locator('button:has-text("Прегледай")').first().click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/4-second-open.png`, fullPage: true });
  log("second row expanded captured");
} catch (e) {
  log("ERROR: " + e.message);
  await page.screenshot({ path: `${OUT}/error.png` }).catch(() => {});
} finally {
  await browser.close();
  log("done");
}
