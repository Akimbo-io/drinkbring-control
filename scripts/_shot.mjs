// Screenshot a local dashboard route at 2x for redesign QA.
// Usage: node shot.mjs <path> <outfile> [width] [height] [fullPage:0|1]
import { chromium } from "playwright";

const path = process.argv[2] || "/";
const out = process.argv[3] || "shot.png";
const width = Number(process.argv[4] || 1440);
const height = Number(process.argv[5] || 960);
const fullPage = (process.argv[6] ?? "1") === "1";

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width, height },
  deviceScaleFactor: 2,
});
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});
page.on("pageerror", (e) => errors.push("PAGEERROR: " + e.message));

const resp = await page.goto("http://localhost:3000" + path, {
  waitUntil: "networkidle",
  timeout: 45000,
});
await page.waitForTimeout(700); // let fonts settle

// Optional: click selector before the shot (arg 7); arg 8 = how many (default 1).
const clickSel = process.argv[7];
if (clickSel) {
  const n = Number(process.argv[8] || 1);
  const loc = page.locator(clickSel);
  const count = Math.min(n, await loc.count());
  for (let i = 0; i < count; i++) await loc.nth(i).click();
  await page.waitForTimeout(400);
}

await page.screenshot({ path: out, fullPage });
console.log("status", resp?.status());
console.log("title", await page.title());
if (errors.length) {
  console.log("CONSOLE ERRORS (" + errors.length + "):");
  for (const e of errors.slice(0, 15)) console.log("  - " + e);
} else {
  console.log("no console errors");
}
await browser.close();
