/**
 * Live check of the brand slide: first product of a brand renders, the next one
 * reads the same file back for free. <product A> <product B> <ref image url>
 */
import { readFileSync } from "node:fs";
import path from "node:path";

for (const line of readFileSync(path.join(process.cwd(), ".env"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
}

const [a, b, ref] = process.argv.slice(2);
const { generateBrandSlide } = await import("../src/lib/brand-logo");

for (const [i, name] of [a, b].entries()) {
  const t0 = Date.now();
  const r = await generateBrandSlide(name, `catalog/_e2e-${i}-brand`, ref);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  if ("error" in r) {
    console.log(`${i + 1}. ${name}\n   ERROR ${r.error}  (${secs}s)`);
    continue;
  }
  console.log(
    `${i + 1}. ${name}\n   paid=${r.paid ? "YES (6cr)" : "no  (cache hit)"}  ${secs}s\n   ${r.url}`,
  );
}
