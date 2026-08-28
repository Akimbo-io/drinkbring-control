/** Sample the 4 corner pixels of an image — replicates the corner test in
 *  composeCleanStudio (>=3 of 4 must be alpha<16 OR r,g,b all >=224). */
import fs from "node:fs";
import { loadImage, createCanvas } from "@napi-rs/canvas";
const src = process.argv[2];
const img = await loadImage(fs.readFileSync(src));
const w = img.width;
const h = img.height;
const c = createCanvas(w, h);
const ctx = c.getContext("2d");
ctx.drawImage(img, 0, 0);
const d = ctx.getImageData(0, 0, w, h).data;
const px = (x: number, y: number) => {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2], d[i + 3]] as const;
};
const bg = (x: number, y: number) => {
  const [r, g, b, a] = px(x, y);
  return a < 16 || (r >= 224 && g >= 224 && b >= 224);
};
console.log(`size ${w}x${h}`);
let ok = 0;
for (const [x, y, name] of [[0, 0, "TL"], [w - 1, 0, "TR"], [0, h - 1, "BL"], [w - 1, h - 1, "BR"]] as const) {
  const p = px(x as number, y as number);
  const pass = bg(x as number, y as number);
  if (pass) ok++;
  console.log(`${name} rgba=${p.join(",")}  ${pass ? "BG-ok" : "NOT-bg"}`);
}
console.log(`corners passing: ${ok}/4  -> compositor ${ok >= 3 ? "SHOULD RUN" : "BAILS"}`);
