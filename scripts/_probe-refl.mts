/** Measure a reflection: for each row below the contact line, how dark is it
 *  compared with the row it mirrors. <img> <contactY> */
import fs from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";

const [src, C] = process.argv.slice(2);
const contact = +C;
const img = await loadImage(fs.readFileSync(src));
const w = img.width, h = img.height;
const c = createCanvas(w, h);
const ctx = c.getContext("2d");
ctx.drawImage(img, 0, 0);
const d = ctx.getImageData(0, 0, w, h).data;

// mean "ink" of a row = mean(255 - lum) over the object's x-span
const spanOf = (y: number) => {
  let lo = w, hi = -1;
  for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (lum < 245) { if (x < lo) lo = x; if (x > hi) hi = x; }
  }
  return [lo, hi] as const;
};
const inkOf = (y: number, lo: number, hi: number) => {
  let s = 0, n = 0;
  for (let x = lo; x <= hi; x++) {
    const i = (y * w + x) * 4;
    s += 255 - (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    n++;
  }
  return n ? s / n : 0;
};

console.log(`${src}  contact=${contact}`);
console.log("  k   reflY  srcY   inkRefl  inkSrc   ratio");
for (let k = 1; k <= 90; k++) {
  const ry = contact + k, sy = contact - k;
  if (ry >= h || sy < 0) break;
  const [lo, hi] = spanOf(sy);
  if (hi < lo) continue;
  const a = inkOf(ry, lo, hi), b = inkOf(sy, lo, hi);
  if (k % 3 === 0 || k <= 3)
    console.log(`  ${String(k).padStart(3)}  ${ry}  ${sy}   ${a.toFixed(1).padStart(6)}  ${b.toFixed(1).padStart(6)}   ${(b > 1 ? a / b : 0).toFixed(3)}`);
}
