import fs from "node:fs";
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
if (fs.existsSync("C:/Windows/Fonts/arialbd.ttf")) GlobalFonts.registerFromPath("C:/Windows/Fonts/arialbd.ttf", "Lbl");
const pairs: Array<[string, string]> = [["24287", "Laplandia (clear)"], ["22041", "Absolut Grapefruit"], ["24067", "Glenfiddich (opaque)"]];
const CELL = 340, LABEL = 34, PAD = 10;
const W = 2 * (CELL + PAD) + PAD, H = pairs.length * (CELL + LABEL + PAD) + PAD;
const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
ctx.fillStyle = "#e9e9ee"; ctx.fillRect(0, 0, W, H);
for (let r = 0; r < pairs.length; r++) {
  const [sku, name] = pairs[r];
  const cy = PAD + r * (CELL + LABEL + PAD);
  const imgs: Array<[string, string]> = [[".out/bottle-noshadow/" + sku + ".png", "NO shadow"], [".out/bottle-r2/" + sku + ".png", "WITH shadow"]];
  for (let c = 0; c < 2; c++) {
    const cx = PAD + c * (CELL + PAD);
    ctx.fillStyle = "#fff"; ctx.fillRect(cx, cy, CELL, CELL);
    const [p, tag] = imgs[c];
    if (fs.existsSync(p)) { const img = await loadImage(fs.readFileSync(p)); const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, cy + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
    ctx.fillStyle = c === 0 ? "#999" : "#0a0"; ctx.font = "bold 14px Lbl"; ctx.fillText(tag, cx + 6, cy + CELL - 8);
  }
  ctx.fillStyle = "#111"; ctx.font = "bold 16px Lbl"; ctx.fillText(sku + "  " + name, PAD, cy + CELL + 22);
}
fs.writeFileSync(".out/shadow-cmp.png", cv.toBuffer("image/png"));
console.log("ok");
