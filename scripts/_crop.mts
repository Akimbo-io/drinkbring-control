/** Crop + optional zoom: <src> <out> <x> <y> <w> <h> [zoom] */
import fs from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
const [src, out, X, Y, W, H, Z] = process.argv.slice(2);
const img = await loadImage(fs.readFileSync(src));
const x = +X, y = +Y, w = +W, h = +H, z = +(Z || 1);
const c = createCanvas(Math.round(w * z), Math.round(h * z));
const ctx = c.getContext("2d");
ctx.imageSmoothingEnabled = false;
ctx.drawImage(img, x, y, w, h, 0, 0, Math.round(w * z), Math.round(h * z));
fs.writeFileSync(out, c.toBuffer("image/png"));
console.log(`${out} ${Math.round(w * z)}x${Math.round(h * z)}`);
