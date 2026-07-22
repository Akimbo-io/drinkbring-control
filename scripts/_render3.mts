/** <src> <out> <len> <op> <skip> */
import fs from "node:fs";
const [src, out, len, op, skip] = process.argv.slice(2);
process.env.CATALOG_STUDIO_REFL_LEN = len;
process.env.CATALOG_STUDIO_REFL_OP = op;
process.env.CATALOG_STUDIO_REFL_SKIP = skip ?? "0";
const { composeCleanStudio } = await import("../src/lib/catalog-images");
const buf = await composeCleanStudio(fs.readFileSync(src));
if (!buf) { console.error("bail"); process.exit(1); }
fs.writeFileSync(out, buf);
