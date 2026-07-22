/**
 * READ-ONLY confirmation that the /social redesign is live on production.
 * Navigates and asserts markers only — clicks nothing destructive, creates
 * nothing, deletes nothing.
 *   node --env-file=.env scripts/_prod-social-check.mjs
 */
import { chromium } from "playwright";
import fs from "node:fs";

const BASE = process.argv[2] ?? "https://drinkbring-dashboard.vercel.app";
const OUT = new URL("../.uiverify", import.meta.url).pathname.replace(/^\/(\w):/, "$1:");
fs.mkdirSync(OUT, { recursive: true });

const EMAIL = process.env.DEV_LOGIN_EMAIL;
const PASS = process.env.DEV_LOGIN_PASSWORD;
const fails = [];
const ok = (c, l) => {
  console.log(`${c ? "PASS" : "FAIL"}  ${l}`);
  if (!c) fails.push(l);
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });

await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
for (let i = 0; i < 6; i++) {
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASS);
  if ((await page.inputValue("#email")) === EMAIL) break;
  await page.waitForTimeout(400);
}
await page.click('button[type="submit"]');
await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60000 });

await page.goto(`${BASE}/social`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(5000);

ok((await page.getByText("Какво публикуваме?").count()) > 0, "step 01 „Какво публикуваме?“ is live");
ok((await page.getByRole("button", { name: /Качи видео/ }).count()) > 0, "video upload control live");
ok((await page.getByRole("tablist", { name: "Състояние" }).count()) > 0, "queue state tabs live");
ok((await page.getByText("Публикации", { exact: true }).count()) > 0, "„Публикации“ section live");
ok((await page.getByText("Опашка", { exact: true }).count()) === 0, "old „Опашка“ is gone from prod");

await page.screenshot({ path: `${OUT}/prod-social.png`, fullPage: true });
await browser.close();
console.log(`\n${fails.length ? `FAILED: ${fails.join(" | ")}` : "LIVE ON PRODUCTION ✅"}`);
process.exit(fails.length ? 1 : 0);
