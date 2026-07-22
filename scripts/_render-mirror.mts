/** Render a studio slide with explicit mirror settings. <src> <out> <len> <op> */
import fs from "node:fs";
const [src, out, len, op] = process.argv.slice(2);
process.env.CATALOG_STUDIO_REFL_LEN = len;
process.env.CATALOG_STUDIO_REFL_OP = op;
const { composeCleanStudio } = await import("../src/lib/catalog-images");
const buf = await composeCleanStudio(fs.readFileSync(src));
if (!buf) { console.error("bail"); process.exit(1); }
fs.writeFileSync(out, buf);
console.log(`${out} len=${len} op=${op}`);
