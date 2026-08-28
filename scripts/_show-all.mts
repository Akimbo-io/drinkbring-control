/**
 * ONE review of everything so far:
 *   Sheet 1 — the 16 real brand logos (.out/brand-real)
 *   Sheet 2 — all 38 flagged studio slides, composed fresh through the proven
 *             no-key composer (clean glass + mirror + single badge). Slides with
 *             no clean source yet are shown as red "ТРЯБВА ЛИНК" cells.
 * Each studio cell shows the product name + the exact flag you left.
 *
 *   npx tsx scripts/_show-all.mts
 */
import fs from "node:fs";
import path from "node:path";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
process.env.CATALOG_STUDIO_MAXW ??= "0.70";
process.env.CATALOG_STUDIO_TOP ??= "0.16";
process.env.CATALOG_STUDIO_BASE ??= "0.80";
process.env.CATALOG_STUDIO_BADGE_DODGE ??= "0";

import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
for (const f of ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"]) {
  if (fs.existsSync(f)) { GlobalFonts.registerFromPath(f, "Lbl"); break; }
}
const { composeStudioNoKey } = await import("../src/lib/studio-nokey");
const { sanitizePngForCanvas } = await import("../src/lib/png-sanitize");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient();
if (!sb) { console.error("no service role"); process.exit(1); }

const AMAZON_FDC20 = "C:/Users/babas/.claude/image-cache/d929c3d1-c80c-454e-b84b-7c98e54afe34/10.png";
const autofind: Record<string, string> = JSON.parse(fs.readFileSync(".out/autofind-sources.json", "utf8"));

// Best source per studio SKU (URL or local path). Merges the scraper's finds
// with hand-picked clean shots. Deliberately OMITTED skus render as ТРЯБВА ЛИНК.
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
// The corrected single-bottle sources found by the stricter scraper + the
// SerpAPI hand-picks OVERRIDE everything above (they fix the boxes, extra
// glasses, wrong brands and our-CDN double-badge hits).
if (fs.existsSync(".out/clean-sources.json")) {
  Object.assign(SOURCES, JSON.parse(fs.readFileSync(".out/clean-sources.json", "utf8")));
}

type Cell = { title: string; sub: string; buf: Buffer | null; needLink: boolean };

async function fetchBuf(src: string): Promise<Buffer | null> {
  try {
    if (!src.startsWith("http")) return fs.existsSync(src) ? fs.readFileSync(src) : null;
    const r = await fetch(src, { headers: { "user-agent": "Mozilla/5.0" } });
    return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
  } catch { return null; }
}
async function safeLoad(buf: Buffer) {
  try { return await loadImage(buf); } catch { try { return await loadImage(sanitizePngForCanvas(buf)); } catch { return null; } }
}

async function montage(cells: Cell[], cols: number, cell: number, key: string): Promise<string> {
  const LABEL = 58, PAD = 12;
  const rows = Math.ceil(cells.length / cols);
  const W = cols * cell + (cols + 1) * PAD;
  const H = rows * (cell + LABEL) + (rows + 1) * PAD;
  const cv = createCanvas(W, H);
  const ctx = cv.getContext("2d");
  ctx.fillStyle = "#ececef"; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < cells.length; i++) {
    const cx = PAD + (i % cols) * (cell + PAD);
    const cy = PAD + Math.floor(i / cols) * (cell + LABEL + PAD);
    const c = cells[i];
    ctx.fillStyle = c.needLink ? "#fdeaea" : "#fff";
    ctx.fillRect(cx, cy, cell, cell);
    const img = c.buf ? await safeLoad(c.buf) : null;
    if (img) {
      const s = Math.min(cell / img.width, cell / img.height);
      ctx.drawImage(img, cx + (cell - img.width * s) / 2, cy + (cell - img.height * s) / 2, img.width * s, img.height * s);
    } else {
      ctx.fillStyle = "#b00020"; ctx.font = "bold 20px Lbl";
      ctx.fillText("ТРЯБВА ЛИНК", cx + cell / 2 - 68, cy + cell / 2);
    }
    ctx.fillStyle = c.needLink ? "#b00020" : "#111"; ctx.font = "bold 19px Lbl";
    ctx.fillText(c.title.slice(0, 34), cx + 4, cy + cell + 22);
    ctx.fillStyle = "#666"; ctx.font = "15px Lbl";
    ctx.fillText(c.sub.slice(0, 46), cx + 4, cy + cell + 44);
  }
  await sb!.storage.from("media").upload(key, cv.toBuffer("image/png"), { contentType: "image/png", upsert: true });
  return `${sb!.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`;
}

// ---- Sheet 1: brand logos ----
const BRAND_NAMES: Record<string, string> = {
  "1174": "Chivas Regal 12", "22041": "Absolut Grapefruit", "22692": "Marie Brizard",
  "22725": "Shanky's Whip", "23437": "Michter's Rye", "23448": "Arran",
  "23463": "Michter's Sour Mash", "23685": "Chivas Regal 18", "23726": "Absolut Blu",
  "23746": "Royal Salute", "23747": "Chivas Regal 12", "24002": "Frapin",
  "24077": "Woodford Reserve", "24080": "Chivas Regal 21", "24093": "Flor de Cana 12",
  "24122": "Chivas Regal 12",
};
const brandDir = path.join(process.cwd(), ".out", "brand-real");
const brandCells: Cell[] = fs.readdirSync(brandDir).filter((f) => f.endsWith(".png")).sort().map((f) => {
  const sku = f.replace(".png", "");
  return { title: BRAND_NAMES[sku] ?? sku, sub: sku, buf: fs.readFileSync(path.join(brandDir, f)), needLink: false };
});
const brandUrl = await montage(brandCells, 4, 340, "catalog/_review/all-brands.png");
console.log(`\n🔗 МАРКИ (${brandCells.length}): ${brandUrl}`);

// ---- Sheet 2: studio slides ----
const inv: Array<{ sku: string; name: string; slots: string[]; issues: Record<string, string> }> =
  JSON.parse(fs.readFileSync(".out/flag-inventory.json", "utf8"));
const studioRows = inv.filter((r) => r.slots.includes("clean"));

const studioCells: Cell[] = [];
let composed = 0, needLink = 0;
for (const r of studioRows) {
  const src = SOURCES[r.sku];
  let buf: Buffer | null = null;
  if (src) {
    const raw = await fetchBuf(src);
    if (raw) buf = await composeStudioNoKey(raw);
  }
  const ok = !!buf;
  if (ok) composed++; else needLink++;
  studioCells.push({
    title: `${r.sku} ${r.name}`.replace(/\s+\d[\d./]*$/, "").slice(0, 34),
    sub: r.issues.clean === "." ? "(маркиран)" : r.issues.clean,
    buf,
    needLink: !ok,
  });
  console.log(`${r.sku} ${ok ? "ok" : "ТРЯБВА ЛИНК"}`);
}
const studioUrl = await montage(studioCells, 4, 340, "catalog/_review/all-studio.png");
console.log(`\n🔗 СТУДИО (${studioCells.length}): ${studioUrl}`);
console.log(`\nсглобени: ${composed} · чакат линк: ${needLink}`);
