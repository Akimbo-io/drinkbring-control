import fs from "node:fs";
import path from "node:path";
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
if (fs.existsSync("C:/Windows/Fonts/arialbd.ttf")) GlobalFonts.registerFromPath("C:/Windows/Fonts/arialbd.ttf", "Lbl");
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) { const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue; const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim(); }
const OUT = path.join(process.cwd(), ".out", "scene-opt");
const items: Array<[string, string]> = [
  ["1-warm-bar", "1 · Warm bourbon bar"],
  ["2-marble-studio", "2 · Bright marble studio"],
  ["3-dark-spotlight", "3 · Dark spotlight luxe"],
  ["4-sunlit-wood", "4 · Sunlit wood + greenery"],
  ["5-smoke", "5 · Smoke & spotlight"],
];
const COLS = 3, CELL = 400, LABEL = 38, PAD = 12;
const rowsN = Math.ceil(items.length / COLS);
const W = COLS * (CELL + PAD) + PAD, H = rowsN * (CELL + LABEL + PAD) + PAD;
const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
ctx.fillStyle = "#e9e9ee"; ctx.fillRect(0, 0, W, H);
for (let i = 0; i < items.length; i++) {
  const [id, tag] = items[i];
  const cx = PAD + (i % COLS) * (CELL + PAD);
  const cy = PAD + Math.floor(i / COLS) * (CELL + LABEL + PAD);
  ctx.fillStyle = "#fff"; ctx.fillRect(cx, cy, CELL, CELL);
  const p = path.join(OUT, `${id}.png`);
  if (fs.existsSync(p)) { const img = await loadImage(fs.readFileSync(p)); const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, cy + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
  ctx.fillStyle = "#111"; ctx.font = "bold 18px Lbl"; ctx.fillText(tag, cx + 6, cy + CELL + 26);
}
fs.writeFileSync(path.join(OUT, "sheet.png"), cv.toBuffer("image/png"));
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const key = "catalog/_review/r2-scene-options.png";
await sb.storage.from("media").upload(key, fs.readFileSync(path.join(OUT, "sheet.png")), { contentType: "image/png", upsert: true });
console.log(`${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
