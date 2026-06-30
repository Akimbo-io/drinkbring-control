import { chromium } from "playwright";

// Usage: node scripts/_shot-file.mjs <fileUrl> <selector> <outPng> [width]
const [fileUrl, selector, out, width] = process.argv.slice(2);

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: Number(width) || 1320, height: 1000 },
  deviceScaleFactor: 2,
});
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(fileUrl, { waitUntil: "networkidle" });
await page.waitForTimeout(400); // let webfonts settle
await page.locator(selector).screenshot({ path: out });
if (errors.length) console.log("console errors:", errors.join(" | "));
console.log("shot →", out);
await browser.close();
