/**
 * End-to-end dry run of the studio slide for a real product: search → rank →
 * vision gate → compose. Writes the slide locally; uploads nothing, spends no
 * kie.ai money. <product name> [category] [outfile]
 */
import fs from "node:fs";
import { readFileSync } from "node:fs";

for (const line of readFileSync(new URL("../.env", import.meta.url), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
}
process.env.CATALOG_SOURCE_DEBUG = "1";

const [name, category, out] = process.argv.slice(2);
const { findProductSourceImage } = await import("../src/lib/image-search");
const { composeCleanStudio } = await import("../src/lib/catalog-images");

console.log(`\n=== source search: "${name}" (${category || "no category"}) ===`);
const t0 = Date.now();
const found = await findProductSourceImage(name, category ?? null);
console.log(`\nchose: ${found ?? "NOTHING"}   (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
if (!found) process.exit(1);

const res = await fetch(found);
const buf = Buffer.from(await res.arrayBuffer());
console.log(`fetched ${(buf.length / 1024).toFixed(0)} kB`);
fs.writeFileSync(`${out}.src.img`, buf);

const slide = await composeCleanStudio(buf);
if (!slide) {
  console.log("composeCleanStudio BAILED — would fall back to a PAID ai clean");
  process.exit(2);
}
fs.writeFileSync(out, slide);
console.log(`studio slide -> ${out}  ${(slide.length / 1024).toFixed(0)} kB`);
