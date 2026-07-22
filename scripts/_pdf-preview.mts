/** Screenshot each A4 page of the showcase HTML, so the layout can be checked. */
import { chromium } from "playwright";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [src, outDir] = process.argv.slice(2);
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1123, height: 794 }, deviceScaleFactor: 1.4 });
await p.goto(pathToFileURL(path.resolve(src)).href, { waitUntil: "networkidle" });
const pages = p.locator("section.page");
const n = await pages.count();
for (let i = 0; i < n; i++) {
  await pages.nth(i).screenshot({ path: `${outDir}/pg${i + 1}.png` });
}
console.log(`${n} pages`);
await b.close();
