/** Side-by-side, each scaled to the same height. <out> <img>... */
import fs from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
const [out, ...srcs] = process.argv.slice(2);
const H = 900;
const imgs = await Promise.all(srcs.map(async (s) => loadImage(fs.readFileSync(s))));
const ws = imgs.map((i) => Math.round((i.width / i.height) * H));
const c = createCanvas(ws.reduce((a, b) => a + b, 0), H);
const ctx = c.getContext("2d");
ctx.imageSmoothingQuality = "high";
ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, H);
let x = 0;
imgs.forEach((im, i) => { ctx.drawImage(im, x, 0, ws[i], H); x += ws[i]; });
fs.writeFileSync(out, c.toBuffer("image/png"));
console.log(`${out} ${c.width}x${H}`);
