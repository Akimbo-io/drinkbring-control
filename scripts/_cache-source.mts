/** Resolve a product's source photo ONCE and cache it, so studio-slide tuning
 *  (which is pure code, no AI) can iterate for free. */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const { findProductSourceImage } = await import("../src/lib/image-search");
const [out, name, cat] = process.argv.slice(2);
const url = await findProductSourceImage(name, cat ?? null);
if (!url) { console.error("no source"); process.exit(1); }
const buf = Buffer.from(await (await fetch(url, { headers: { "user-agent": "Mozilla/5.0" } })).arrayBuffer());
fs.writeFileSync(out, buf);
console.log(`${out}  ${(buf.length / 1024).toFixed(0)}kB  <- ${url}`);
