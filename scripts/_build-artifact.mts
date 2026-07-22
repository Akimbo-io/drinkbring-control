/** Downscale the review images and emit them as a JSON map of data URIs. */
import fs from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { sanitizePngForCanvas } from "../src/lib/png-sanitize";

const SRC: Record<string, string> = {
  monkeyBefore: ".out/lv-0.png",
  monkeyAfter: ".out/FIN-f1.png",
  proseccoBefore: ".out/images/proseko-le-contesse-prosecco-doc-extra-dry-1500ml-11/1-studio.png",
  proseccoAfter: ".out/FIN-f3.png",
  balthazar: ".out/FIN-f2.png",
  kamenitza: ".out/FIN-f4.png",
  brandClean: ".out/images/bio-balthazar-grenache-noir/2-brand.png",
  houseRef: ".out/src/house-prosecco.png",
  srcRaw: ".out/src/f3.img",
  mirOld: ".out/nm-0.55.png",
  vidFrame: ".out/vid/mir06.png",
  // Contact zone, all three at the same scale on the bottle.
  zoomOld: ".out/Z-old.png",
  zoomNew: ".out/Z-new.png",
  zoomHouse: ".out/Z-house.png",
  houseZoom: '.out/W-house.png',
  bsAlamy: '.out/BS-alamy.jpg',
  bsProxy: '.out/BS2.png',
  bsGood: '.out/BS3.png',
  bsBrand: '.out/BSBRAND.png',
  ginStudio: '.out/GIN-studio.png',
  ginBrand: '.out/GIN-brand.png',
  ginLogoRaw: '.out/LOGO.png',
  rimOff: '.out/RF-0.png',
  rimOn: '.out/RF-4.png',
  vAf1: '.out/WA-f1.png',
  vAf3: '.out/WA-f3.png',
  vAf4: '.out/WA-f4.png',
  vBf1: '.out/WB-f1.png',
  vBf3: '.out/WB-f3.png',
  vBf4: '.out/WB-f4.png',
  vCf1: '.out/WC-f1.png',
  vCf3: '.out/WC-f3.png',
  vCf4: '.out/WC-f4.png',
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
