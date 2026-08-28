/** Print a local HTML file to PDF via headless Chromium (keeps clickable links). */
import { chromium } from "playwright";
const src = process.argv[2], out = process.argv[3];
if (!src || !out) { console.error("usage: _html-to-pdf.mts <src.html> <out.pdf>"); process.exit(1); }
const url = "file:///" + src.replace(/\\/g, "/");
const b = await chromium.launch();
const p = await b.newPage();
await p.emulateMedia({ media: "print", colorScheme: "light" });
await p.goto(url, { waitUntil: "networkidle" });
await p.pdf({
  path: out, format: "A4", printBackground: true,
  margin: { top: "12mm", bottom: "12mm", left: "10mm", right: "10mm" },
});
await b.close();
console.log("pdf →", out);
