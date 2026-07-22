/**
 * Run the real brand slide for one product, through the same entry point the
 * dashboard uses. <product name> [productId] [outfile]
 */
import fs from "node:fs";
import path from "node:path";

for (const line of fs.readFileSync(path.join(process.cwd(), ".env"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
}

const [name, id, out] = process.argv.slice(2);
const { generateProductImages } = await import("../src/lib/catalog-images");

const t0 = Date.now();
const r = await generateProductImages({ name }, id ? Number(id) : null, { slides: ["brand"] });
console.log(`ok=${r.ok}  paid=${JSON.stringify(r.paidSlides)}  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (r.warnings?.length) console.log(`warnings: ${r.warnings.join(" | ")}`);
const url = r.slides?.brand;
if (!url) {
  console.log(`NO BRAND SLIDE: ${r.error ?? "unknown"}`);
  process.exit(1);
}
console.log(url);
if (out) {
  const res = await fetch(url);
  fs.writeFileSync(out, Buffer.from(await res.arrayBuffer()));
  console.log(`-> ${out}`);
}
