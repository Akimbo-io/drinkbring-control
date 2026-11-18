/**
 * End-to-end check: does the LIVE entry point (generateProductImages) now produce
 * the no-key studio render for the clean slide? Runs it for a clear-glass bottle,
 * downloads the returned clean slide, saves it for eyeballing.
 */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const { generateProductImages } = await import("../src/lib/catalog-images");
const r = await generateProductImages({ name: "Belvedere Vodka", sku: null, category: "Водка" }, null, { slides: ["clean"] });
console.log("ok:", r.ok, "| paidSlides:", JSON.stringify(r.paidSlides), "| clean:", r.slides.clean, "| warnings:", JSON.stringify(r.warnings));
if (r.slides.clean) {
  const buf = Buffer.from(await (await fetch(r.slides.clean)).arrayBuffer());
  fs.mkdirSync(".out", { recursive: true });
  fs.writeFileSync(".out/wired-clean.png", buf);
  console.log("saved .out/wired-clean.png  (paidSlides empty = free code path = composeStudioNoKey/cleanStudio, NOT AI)");
}
