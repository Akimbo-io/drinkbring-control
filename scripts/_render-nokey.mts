/**
 * Render the no-key studio slide from a LOCAL source file. Pure code: no AI, no
 * network, no database. Pair with _sbs.mts for before/after sheets.
 *
 *   npx tsx scripts/_render-nokey.mts <src.png> <out.png>
 */
import fs from "node:fs";

const [src, out] = process.argv.slice(2);
if (!src || !out) { console.error("usage: _render-nokey.mts <src> <out>"); process.exit(2); }
const { composeStudioNoKey } = await import("../src/lib/studio-nokey");
const png = await composeStudioNoKey(fs.readFileSync(src));
if (!png) { console.error("composer returned null (corner guard / no bottle)"); process.exit(1); }
fs.writeFileSync(out, png);
console.log("wrote", out, png.length, "bytes");
