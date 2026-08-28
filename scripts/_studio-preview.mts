/**
 * Build a BEFORE/AFTER preview montage for the studio "too big" fix and upload
 * it to a temp review path (catalog/_review/…) so Frina can eyeball it via a
 * plain URL. Touches NOTHING live: does not write the real <sku>-clean.png and
 * does not patch the batch.
 *
 * The "after" is composeCleanStudio() at a smaller fit — set here via env before
 * the import so the module-level STUDIO_TOP/BASE constants pick it up.
 *
 *   CATALOG_STUDIO_TOP=0.15 CATALOG_STUDIO_BASE=0.82 npx tsx scripts/_studio-preview.mts
 */
import fs from "node:fs";
import path from "node:path";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}

// The smaller fit (overridable from the shell). Current live default is TOP 0.08
// / BASE 0.89 → bottle spans 81% of the frame; this leaves more air.
process.env.CATALOG_STUDIO_TOP ??= "0.15";
process.env.CATALOG_STUDIO_BASE ??= "0.82";

import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
for (const f of ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"]) {
  if (fs.existsSync(f)) { GlobalFonts.registerFromPath(f, "Lbl"); break; }
}

const { composeCleanStudio } = await import("../src/lib/catalog-images");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient();
if (!sb) { console.error("no service role key"); process.exit(1); }

const B = "https://aiyosscshyvsozookfeb.supabase.co/storage/v1/object/public/media/catalog";
// Solid (non-clear) flagged bottles I already have a clean source for. Clear
// bottles (Tenjaku, Uzo) are excluded — the free key eats glass; they go to AI.
const DEMO = [
  { sku: "24093", name: "Flor de Cana 12", cur: `${B}/24093-clean.png`, src: "https://www.winerelique.com/media/catalog/product/5/5/558E2B8D-DAC9-4843-9B17-C5FD3FAF42DA.jpeg" },
  { sku: "22923", name: "Flor de Cana 20", cur: `${B}/22923-clean.png`, src: "https://youbooze.com/cdn/shop/files/Flor-de-Cana-20-Year-Old-130th-Anniversary-Rum.jpg?v=1736272757&width=1500" },
  { sku: "23799", name: "Woodford Batch Proof", cur: `${B}/23799-clean.png`, src: "https://b21.imgix.net/labels/live/LWHIWOODMX.jpg" },
  { sku: "23469", name: "Woodford Derby", cur: `${B}/23469-clean.png`, src: "https://www.remedyliquor.com/cdn/shop/files/Global_Woodford-Reserve-Derby-152-Bottle_1L-1.png?v=1773779746&width=1946" },
  { sku: "23723", name: "Hennessy Pure White", cur: `${B}/23723-clean.png`, src: "https://flaskfinewines.com/cdn/shop/products/Hennessypurewhite.jpg?v=1668193554&width=1080" },
  { sku: "23536", name: "Twin Fin (badge side)", cur: `${B}/23536-clean.png`, src: "https://hic.wine/cdn/shop/files/TwinFinCoffee.jpg?v=1729191497&width=1200" },
];

async function grab(url: string): Promise<Buffer | null> {
  try {
    const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" } });
    if (!r.ok) return null;
    return Buffer.from(await r.arrayBuffer());
  } catch { return null; }
}

const CELL = 460, LABEL = 60, PAD = 14, COLS = 2;
const rows = DEMO.length;
const W = COLS * CELL + (COLS + 1) * PAD;
const H = rows * (CELL + LABEL) + (rows + 1) * PAD;
const cv = createCanvas(W, H);
const ctx = cv.getContext("2d");
ctx.fillStyle = "#e9e9ee"; ctx.fillRect(0, 0, W, H);

async function cell(buf: Buffer | null, col: number, rowY: number, caption: string, bad: boolean) {
  const cx = PAD + col * (CELL + PAD);
  ctx.fillStyle = "#fff"; ctx.fillRect(cx, rowY, CELL, CELL);
  if (buf) {
    try {
      const img = await loadImage(buf);
      const s = Math.min(CELL / img.width, CELL / img.height);
      const w = img.width * s, h = img.height * s;
      ctx.drawImage(img, cx + (CELL - w) / 2, rowY + (CELL - h) / 2, w, h);
    } catch { /* leave white */ }
  }
  ctx.fillStyle = bad ? "#b00020" : "#0a7d34";
  ctx.font = "bold 26px Lbl";
  ctx.fillText(caption, cx + 6, rowY + CELL + 34);
}

for (let i = 0; i < DEMO.length; i++) {
  const d = DEMO[i];
  const rowY = PAD + i * (CELL + LABEL + PAD);
  const [curBuf, srcBuf] = await Promise.all([grab(d.cur), grab(d.src)]);
  const after = srcBuf ? await composeCleanStudio(srcBuf) : null;
  await cell(curBuf, 0, rowY, `${d.sku} ${d.name} — СЕГА (too big)`, true);
  await cell(after, 1, rowY, after ? `${d.sku} — НОВО (smaller)` : `${d.sku} — compose FAILED`, !after);
  console.log(`${d.sku}: after=${after ? "ok" : "NULL"}`);
}

const key = "catalog/_review/studio-size-preview.png";
const { error } = await sb.storage.from("media").upload(key, cv.toBuffer("image/png"), { contentType: "image/png", upsert: true });
if (error) { console.error("upload failed", error.message); process.exit(1); }
console.log(`\n🔗 ${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
