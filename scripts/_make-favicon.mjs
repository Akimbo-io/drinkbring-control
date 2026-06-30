/**
 * Generate app-router icons from the DrinkBring logo.
 *   src/app/icon.png        64x64  → <link rel="icon"> (browser tab)
 *   src/app/apple-icon.png  180x180 → iOS home screen
 *   src/app/favicon.ico     32x32 PNG-in-ICO → legacy /favicon.ico
 * Run from project root:  node scripts/_make-favicon.mjs
 */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { writeFileSync } from "node:fs";

const SRC = "public/brand/drinkbring-logo.png";

function pngAt(img, size) {
  const c = createCanvas(size, size);
  const ctx = c.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(img, 0, 0, size, size);
  return c.toBuffer("image/png");
}

/** Wrap a PNG buffer as a single-image .ico (browsers accept PNG-compressed ICO). */
function pngToIco(png, size) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);            // reserved
  header.writeUInt16LE(1, 2);            // type: icon
  header.writeUInt16LE(1, 4);            // image count
  const entry = Buffer.alloc(16);
  entry.writeUInt8(size >= 256 ? 0 : size, 0); // width  (0 == 256)
  entry.writeUInt8(size >= 256 ? 0 : size, 1); // height
  entry.writeUInt8(0, 2);                // palette
  entry.writeUInt8(0, 3);                // reserved
  entry.writeUInt16LE(1, 4);             // color planes
  entry.writeUInt16LE(32, 6);            // bits per pixel
  entry.writeUInt32LE(png.length, 8);    // image size
  entry.writeUInt32LE(6 + 16, 12);       // offset
  return Buffer.concat([header, entry, png]);
}

const img = await loadImage(SRC);
console.log(`source ${SRC} → ${img.width}x${img.height}`);

writeFileSync("src/app/icon.png", pngAt(img, 64));
writeFileSync("src/app/apple-icon.png", pngAt(img, 180));
writeFileSync("src/app/favicon.ico", pngToIco(pngAt(img, 32), 32));

console.log("✅ wrote src/app/icon.png (64), apple-icon.png (180), favicon.ico (32)");
