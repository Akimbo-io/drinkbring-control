/** Labelled side-by-side sheet. Usage: <out.png> <label=path:x0,y0,x1,y1> ... */
import fs from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
const [out, ...specs] = process.argv.slice(2);
const W = 620, PAD = 46;
const tiles = [];
for (const s of specs) {
  const eq = s.indexOf("=");
  const label = s.slice(0, eq);
  const rest = s.slice(eq + 1);
  const at = rest.lastIndexOf(":");
  const img = await loadImage(rest.slice(0, at));
  const [a, b, c, d] = rest.slice(at + 1).split(",").map(Number);
  tiles.push({ label, img, sx: img.width * a, sy: img.height * b, sw: img.width * (c - a), sh: img.height * (d - b) });
}
const hs = tiles.map((t) => Math.round((t.sh / t.sw) * W));
const H = Math.max(...hs) + PAD;
const cv = createCanvas(W * tiles.length + 10 * (tiles.length - 1), H);
const ctx = cv.getContext("2d");
ctx.fillStyle = "#e9e9e9"; ctx.fillRect(0, 0, cv.width, cv.height);
tiles.forEach((t, i) => {
  const x = i * (W + 10);
  ctx.drawImage(t.img, t.sx, t.sy, t.sw, t.sh, x, PAD, W, hs[i]);
  ctx.fillStyle = "#111"; ctx.font = "bold 30px sans-serif"; ctx.textBaseline = "middle";
  ctx.fillText(t.label, x + 12, PAD / 2);
});
fs.writeFileSync(out, cv.toBuffer("image/png"));
console.log(out);
