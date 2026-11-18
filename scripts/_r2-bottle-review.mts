/** Montage of the 8 newly composed bottles (.out/bottle-r2/<sku>.png) for review. */
import fs from "node:fs";
import path from "node:path";
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
for (const f of ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"]) {
  if (fs.existsSync(f)) { GlobalFonts.registerFromPath(f, "Lbl"); break; }
}
const OUT = path.join(process.cwd(), ".out", "bottle-r2");
const inv = JSON.parse(fs.readFileSync(".out/flag-inventory.json", "utf8")) as Array<{ sku: string; name: string; slots: string[] }>;
const names: Record<string, string> = Object.fromEntries(inv.map((r) => [r.sku, r.name]));
const skus = ["22725", "24097", "24546", "24067", "24098", "24287", "22041", "23981"];
const COLS = 4, CELL = 340, LABEL = 40, PAD = 10;
const rowsN = Math.ceil(skus.length / COLS);
const W = COLS * (CELL + PAD) + PAD, H = rowsN * (CELL + LABEL + PAD) + PAD;
const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
ctx.fillStyle = "#e9e9ee"; ctx.fillRect(0, 0, W, H);
for (let i = 0; i < skus.length; i++) {
  const sku = skus[i];
  const cx = PAD + (i % COLS) * (CELL + PAD);
  const cy = PAD + Math.floor(i / COLS) * (CELL + LABEL + PAD);
  ctx.fillStyle = "#fff"; ctx.fillRect(cx, cy, CELL, CELL);
  const p = path.join(OUT, `${sku}.png`);
  if (fs.existsSync(p)) { const img = await loadImage(fs.readFileSync(p)); const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, cy + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
  ctx.fillStyle = "#111"; ctx.font = "bold 17px Lbl";
  ctx.fillText(`${sku}  ${names[sku] ?? ""}`.slice(0, 34), cx + 4, cy + CELL + 24);
}
const file = path.join(OUT, "review.png");
fs.writeFileSync(file, cv.toBuffer("image/png"));
console.log(`📄 ${file}`);
