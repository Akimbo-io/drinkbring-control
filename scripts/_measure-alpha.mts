import fs from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
const buf = fs.readFileSync(process.argv[2] + "/belv-source.png");
const img = await loadImage(buf);
const w = img.width, h = img.height;
const c = createCanvas(w, h); const ctx = c.getContext("2d"); ctx.drawImage(img, 0, 0);
const d = ctx.getImageData(0, 0, w, h).data;
const cx = Math.floor(w / 2);
console.log(`dims ${w}x${h} center col ${cx}`);
for (let f = 30; f <= 100; f += 5) {
  const y = Math.min(h - 1, Math.floor(h * f / 100));
  const i = (y * w + cx) * 4;
  const L = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) | 0;
  console.log(`y=${String(y).padStart(4)} (${String(f).padStart(3)}%)  a=${String(d[i+3]).padStart(3)}  L=${L}`);
}
