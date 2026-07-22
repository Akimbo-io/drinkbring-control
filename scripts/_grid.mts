/** Label a grid of slides: <out> <cols> <label:file> ... */
import fs from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";

const [out, C, ...items] = process.argv.slice(2);
const cols = +C;
const CELL = 460;
const PAD = 34;
const rows = Math.ceil(items.length / cols);
const c = createCanvas(cols * CELL, rows * (CELL + PAD));
const ctx = c.getContext("2d");
ctx.fillStyle = "#ffffff";
ctx.fillRect(0, 0, c.width, c.height);
ctx.imageSmoothingQuality = "high";
for (let i = 0; i < items.length; i++) {
  const [label, file] = items[i].split("=");
  const img = await loadImage(fs.readFileSync(file));
  const x = (i % cols) * CELL;
  const y = Math.floor(i / cols) * (CELL + PAD);
  ctx.fillStyle = "#111111";
  ctx.font = "600 22px sans-serif";
  ctx.fillText(label, x + 12, y + 24);
  ctx.drawImage(img, x, y + PAD, CELL, CELL);
}
fs.writeFileSync(out, c.toBuffer("image/png"));
console.log(`${out} ${c.width}x${c.height}`);
