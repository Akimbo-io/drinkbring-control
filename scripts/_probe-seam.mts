/** Luminance down the middle column around the contact line. <img> [x] */
import fs from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
const [src, X] = process.argv.slice(2);
const img = await loadImage(fs.readFileSync(src));
const c = createCanvas(img.width, img.height);
const ctx = c.getContext("2d");
ctx.drawImage(img, 0, 0);
const d = ctx.getImageData(0, 0, img.width, img.height).data;
const x = X ? +X : Math.round(img.width * 0.42);
const rows: string[] = [];
let lastDark = -1;
for (let y = 0; y < img.height; y++) {
  const i = (y * img.width + x) * 4;
  const lum = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
  if (lum < 60) lastDark = y;
}
for (let y = lastDark - 6; y <= Math.min(img.height - 1, lastDark + 40); y++) {
  const i = (y * img.width + x) * 4;
  const lum = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
  rows.push(`${y}:${lum}`);
}
console.log(`${src} x=${x} lastDark=${lastDark}`);
console.log("  " + rows.join("  "));
