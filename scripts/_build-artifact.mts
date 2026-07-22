/** Downscale the review images and emit them as a JSON map of data URIs. */
import fs from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { sanitizePngForCanvas } from "../src/lib/png-sanitize";

const SRC: Record<string, string> = {
  monkeyBefore: ".out/lv-0.png",
  monkeyAfter: ".out/final-f1.png",
  proseccoBefore: ".out/images/proseko-le-contesse-prosecco-doc-extra-dry-1500ml-11/1-studio.png",
  proseccoAfter: ".out/final-f3.png",
  balthazar: ".out/final-f2.png",
  kamenitza: ".out/final-f4.png",
  brandClean: ".out/images/bio-balthazar-grenache-noir/2-brand.png",
  houseRef: ".out/src/house-prosecco.png",
  mirA: ".out/nm-0.40.png",
  mirB: ".out/nm-0.55.png",
  mirC: ".out/nm-0.70.png",
  vidFrame: ".out/vid/mir06.png",
  mirOld: ".out/op-0.60.png",
};

const W = 1000;
const out: Record<string, string> = {};
for (const [k, p] of Object.entries(SRC)) {
  if (!fs.existsSync(p)) { console.error(`missing ${p}`); continue; }
  const img = await loadImage(sanitizePngForCanvas(fs.readFileSync(p)));
  const w = Math.min(W, img.width); // never upscale: it only adds weight, not detail
  const h = Math.round((img.height / img.width) * w);
  const c = createCanvas(w, h);
  const ctx = c.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const buf = c.toBuffer("image/jpeg", 88);
  out[k] = `data:image/jpeg;base64,${buf.toString("base64")}`;
  console.error(`${k}  ${w}px  ${(buf.length / 1024).toFixed(0)}kB`);
}
fs.writeFileSync(".out/artifact-images.json", JSON.stringify(out));
console.error(`total ${(fs.statSync(".out/artifact-images.json").size / 1024).toFixed(0)}kB`);
