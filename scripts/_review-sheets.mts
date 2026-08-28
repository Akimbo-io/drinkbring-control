/**
 * Build two review sheets of finished work and upload them for Frina:
 *   1. all 16 real brand logos (from .out/brand-real)
 *   2. the studio slides finished so far, composed fresh at the locked geometry
 * Robust: bad PNGs are sanitized / skipped, never crash the montage.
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
const { composeCleanStudio } = await import("../src/lib/catalog-images");
const { sanitizePngForCanvas } = await import("../src/lib/png-sanitize");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient();
if (!sb) { console.error("no service role"); process.exit(1); }

const BRAND_NAMES: Record<string, string> = {
  "1174": "Chivas Regal 12", "22041": "Absolut Grapefruit", "22692": "Marie Brizard",
  "22725": "Shanky's Whip", "23437": "Michter's Rye", "23448": "Arran",
  "23463": "Michter's Small Batch", "23685": "Chivas Regal 18", "23726": "Absolut Blu",
  "23746": "Royal Salute", "23747": "Chivas Regal 12", "24002": "Frapin",
  "24077": "Woodford Reserve", "24080": "Chivas Regal 21", "24093": "Flor de Cana 12",
  "24122": "Chivas Regal 12",
};

async function upload(buf: Buffer, key: string): Promise<string> {
  await sb!.storage.from("media").upload(key, buf, { contentType: "image/png", upsert: true });
  return `${sb!.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`;
}
async function safeLoad(buf: Buffer) {
  try { return await loadImage(buf); } catch { try { return await loadImage(sanitizePngForCanvas(buf)); } catch { return null; } }
}

// Generic montage of {label, buf} cells → 3 cols.
async function montage(cells: Array<{ label: string; buf: Buffer | null }>, key: string, bg = "#ececef"): Promise<string> {
  const COLS = 3, CELL = 400, LABEL = 40, PAD = 12;
  const rows = Math.ceil(cells.length / COLS);
  const W = COLS * CELL + (COLS + 1) * PAD;
  const H = rows * (CELL + LABEL) + (rows + 1) * PAD;
  const cv = createCanvas(W, H);
  const ctx = cv.getContext("2d");
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < cells.length; i++) {
    const cx = PAD + (i % COLS) * (CELL + PAD);
    const cy = PAD + Math.floor(i / COLS) * (CELL + LABEL + PAD);
    ctx.fillStyle = "#fff"; ctx.fillRect(cx, cy, CELL, CELL);
    const img = cells[i].buf ? await safeLoad(cells[i].buf!) : null;
    if (img) {
      const s = Math.min(CELL / img.width, CELL / img.height);
      ctx.drawImage(img, cx + (CELL - img.width * s) / 2, cy + (CELL - img.height * s) / 2, img.width * s, img.height * s);
    } else {
      ctx.fillStyle = "#c00"; ctx.font = "18px Lbl"; ctx.fillText("—", cx + 10, cy + 30);
    }
    ctx.fillStyle = "#111"; ctx.font = "bold 22px Lbl";
    ctx.fillText(cells[i].label.slice(0, 30), cx + 4, cy + CELL + 27);
  }
  return upload(cv.toBuffer("image/png"), key);
}

// --- Brand sheet ---
const brandDir = path.join(process.cwd(), ".out", "brand-real");
const brandCells = fs.readdirSync(brandDir).filter((f) => f.endsWith(".png")).sort().map((f) => {
  const sku = f.replace(".png", "");
  return { label: `${BRAND_NAMES[sku] ?? sku}`, buf: fs.readFileSync(path.join(brandDir, f)) };
});
const brandUrl = await montage(brandCells, "catalog/_review/sheet-brands.png");

// --- Studio sheet (the finished solids, composed fresh) ---
const AMAZON_2 = "C:/Users/babas/.claude/image-cache/d929c3d1-c80c-454e-b84b-7c98e54afe34/10.png";
const STUDIO: Array<{ sku: string; label: string; src: string }> = [
  { sku: "24093", label: "Flor de Cana 12", src: "https://www.winerelique.com/media/catalog/product/5/5/558E2B8D-DAC9-4843-9B17-C5FD3FAF42DA.jpeg" },
  { sku: "22923", label: "Flor de Cana 20", src: AMAZON_2 },
  { sku: "23469", label: "Woodford Derby", src: "https://www.remedyliquor.com/cdn/shop/files/Global_Woodford-Reserve-Derby-152-Bottle_1L-1.png?v=1773779746&width=1946" },
  { sku: "23723", label: "Hennessy Pure White", src: "https://flaskfinewines.com/cdn/shop/products/Hennessypurewhite.jpg?v=1668193554&width=1080" },
  { sku: "23536", label: "Twin Fin", src: "https://hic.wine/cdn/shop/files/TwinFinCoffee.jpg?v=1729191497&width=1200" },
];
const studioCells: Array<{ label: string; buf: Buffer | null }> = [];
for (const s of STUDIO) {
  const srcBuf = s.src.startsWith("http")
    ? Buffer.from(await (await fetch(s.src, { headers: { "user-agent": "Mozilla/5.0" } })).arrayBuffer())
    : fs.readFileSync(s.src);
  studioCells.push({ label: s.label, buf: await composeCleanStudio(srcBuf) });
}
const studioUrl = await montage(studioCells, "catalog/_review/sheet-studio.png");

console.log(`\n🔗 BRANDS (16): ${brandUrl}`);
console.log(`🔗 STUDIO so far (5): ${studioUrl}`);
