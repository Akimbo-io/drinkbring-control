/** Detect + crop off a solid dark bottom band (e.g. an Alamy "www.alamy.com"
 *  footer) so the corners read white again. Scans up from the bottom for the
 *  first row whose left+right edges stop being dark. <src> <out> */
import fs from "node:fs";
import { loadImage, createCanvas } from "@napi-rs/canvas";
const [src, out] = process.argv.slice(2);
const img = await loadImage(fs.readFileSync(src));
const w = img.width;
const h = img.height;
const c = createCanvas(w, h);
const ctx = c.getContext("2d");
ctx.drawImage(img, 0, 0);
const d = ctx.getImageData(0, 0, w, h).data;
const dark = (x: number, y: number) => {
  const i = (y * w + x) * 4;
  return d[i] < 40 && d[i + 1] < 40 && d[i + 2] < 40;
};
let bandTop = h;
for (let y = h - 1; y >= 0; y--) {
  if (dark(3, y) && dark(w - 4, y)) bandTop = y;
  else break;
}
const keep = Math.max(1, bandTop - 2);
const cut = h - keep;
const oc = createCanvas(w, keep);
const octx = oc.getContext("2d");
octx.drawImage(img, 0, 0, w, keep, 0, 0, w, keep);
fs.writeFileSync(out, oc.toBuffer("image/jpeg"));
console.log(`${out}  ${w}x${keep}  (removed ${cut}px dark band, band top y=${bandTop})`);
