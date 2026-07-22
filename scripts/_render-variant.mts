/** Render ONE studio slide from a cached source with given mirror settings.
 *  Pure code, no AI, no network -> free to iterate.
 *  Usage: <src> <out.png> <REFL_LEN> <REFL_OP> [FIT] */
import fs from "node:fs";
const [src, out, len, op, fit] = process.argv.slice(2);
process.env.CATALOG_STUDIO_REFL_LEN = len;
process.env.CATALOG_STUDIO_REFL_OP = op;
if (fit) process.env.CATALOG_STUDIO_LEVELS = fit;
const { composeCleanStudio } = await import("../src/lib/catalog-images");
const buf = await composeCleanStudio(fs.readFileSync(src));
if (!buf) { console.error("compositor bailed"); process.exit(1); }
fs.writeFileSync(out, buf);
console.log(`${out}  len=${len} op=${op}${fit ? ` fit=${fit}` : ""}`);
