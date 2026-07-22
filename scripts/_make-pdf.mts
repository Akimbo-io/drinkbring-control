/** Render an HTML file to PDF with Playwright. <in.html> <out.pdf> */
import { chromium } from "playwright";
import path from "node:path";

const [src, out] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(`file://${path.resolve(src).replace(/\\/g, "/")}`, { waitUntil: "networkidle" });
await page.pdf({
  path: out,
  format: "A4",
  printBackground: true,
  margin: { top: "0", bottom: "0", left: "0", right: "0" },
});
await browser.close();
console.log(`wrote ${out}`);
