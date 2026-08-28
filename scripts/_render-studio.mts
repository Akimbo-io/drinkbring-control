/**
 * Render each of the 38 fixed studio slides full-size (composeStudioNoKey at the
 * locked geometry) and upload to its own storage key catalog/<sku>-clean.png.
 * Saves .out/studio-urls.json (sku → cache-busted public URL) for the apply step.
 * Uploading image FILES is always safe (only the batch JSON pointer collides).
 *
 *   npx tsx scripts/_render-studio.mts
 */
import fs from "node:fs";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
process.env.CATALOG_STUDIO_MAXW ??= "0.70";
process.env.CATALOG_STUDIO_TOP ??= "0.16";
process.env.CATALOG_STUDIO_BASE ??= "0.80";
process.env.CATALOG_STUDIO_BADGE_DODGE ??= "0";

const { composeStudioNoKey } = await import("../src/lib/studio-nokey");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;

const AMAZON_FDC20 = "C:/Users/babas/.claude/image-cache/d929c3d1-c80c-454e-b84b-7c98e54afe34/10.png";
const autofind: Record<string, string> = JSON.parse(fs.readFileSync(".out/autofind-sources.json", "utf8"));
// Same source resolution as _show-all.mts: scraper finds + hand-picked clean
// shots, then the corrected clean-sources.json OVERRIDES everything.
const SOURCES: Record<string, string> = {
  ...autofind,
  "22923": AMAZON_FDC20,
  "23469": "https://www.remedyliquor.com/cdn/shop/files/Global_Woodford-Reserve-Derby-152-Bottle_1L-1.png?v=1773779746&width=1946",
  "23536": "https://hic.wine/cdn/shop/files/TwinFinCoffee.jpg?v=1729191497&width=1200",
  "23723": "https://flaskfinewines.com/cdn/shop/products/Hennessypurewhite.jpg?v=1668193554&width=1080",
  "24093": "https://www.winerelique.com/media/catalog/product/5/5/558E2B8D-DAC9-4843-9B17-C5FD3FAF42DA.jpeg",
  "24550": "https://static.winestreet.ru/off-line/goods_file/305477/file_L.webp",
  "23126": "https://www.sid-shop.com/media/catalog/product/d/a/dartemis_1.jpeg",
};
if (fs.existsSync(".out/clean-sources.json")) {
  Object.assign(SOURCES, JSON.parse(fs.readFileSync(".out/clean-sources.json", "utf8")));
}

const inv: Array<{ sku: string; slots: string[] }> = JSON.parse(fs.readFileSync(".out/flag-inventory.json", "utf8"));
const studioSkus = inv.filter((r) => r.slots.includes("clean")).map((r) => r.sku);

const urls: Record<string, string> = {};
const fails: string[] = [];
for (const sku of studioSkus) {
  const src = SOURCES[sku];
  let buf: Buffer | null = null;
  if (src) {
    try {
      const raw = src.startsWith("http")
        ? Buffer.from(await (await fetch(src, { headers: { "user-agent": "Mozilla/5.0" } })).arrayBuffer())
        : fs.readFileSync(src);
      buf = await composeStudioNoKey(raw);
    } catch { /* fail */ }
  }
  if (!buf) { fails.push(sku); console.log(`${sku} FAIL`); continue; }
  const key = `catalog/${sku}-clean.png`;
  const { error } = await sb.storage.from("media").upload(key, buf, { contentType: "image/png", upsert: true });
  if (error) { fails.push(sku); console.log(`${sku} UPLOAD ERR ${error.message}`); continue; }
  urls[sku] = `${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`;
  console.log(`${sku} ok`);
}
fs.writeFileSync(".out/studio-urls.json", JSON.stringify(urls, null, 2));
console.log(`\nuploaded ${Object.keys(urls).length}/${studioSkus.length}  fails: ${fails.join(", ") || "none"}`);
