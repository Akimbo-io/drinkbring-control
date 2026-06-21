/**
 * Slide 1 — product + soft reflection + DrinkBring badge (local, free).
 *
 * Ported in spirit from Valentin's `slide1_reflection.py`, but simpler because
 * our input is already a clean white-background studio shot from kie.ai (no
 * baked-in DrinkBring badge to erase, so no per-product coordinates needed):
 *
 *   1. detect the product's bounding box (non-white pixels on the clean plate)
 *   2. place it on a fresh white square, standing above the mid-line
 *   3. mirror it downward with a quick opacity fade for the reflection
 *   4. stamp the circular DrinkBring badge bottom-right, LAST (never reflected)
 *
 * Uses @napi-rs/canvas (already a dependency, see blog-cover.ts).
 */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import path from "node:path";
import fs from "node:fs";

const LOGO_PATH = path.join(process.cwd(), "public/brand/drinkbring-logo.png");

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Critical + display-affecting chunks we keep; everything else (notably the
// C2PA `caBX`/`jumb` provenance blocks that OpenAI/kie images embed) is dropped.
const KEEP_CHUNKS = new Set([
  "IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "pHYs", "bKGD", "sBIT",
]);

/**
 * Strip non-standard ancillary PNG chunks. kie/OpenAI PNGs carry a C2PA `caBX`
 * chunk that @napi-rs/canvas can't parse (it throws "Invalid SVG image"); keeping
 * only the whitelisted chunks yields a clean, decodable PNG. Original chunk bytes
 * (and their CRCs) are preserved, so the kept data stays valid. Non-PNG buffers
 * pass through untouched.
 */
export function sanitizePng(buf: Buffer): Buffer {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIG)) return buf;
  const parts: Buffer[] = [Buffer.from(PNG_SIG)];
  let off = 8;
  while (off + 12 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const end = off + 12 + len; // length(4) + type(4) + data(len) + crc(4)
    if (end > buf.length) break;
    if (KEEP_CHUNKS.has(type)) parts.push(buf.subarray(off, end));
    if (type === "IEND") break;
    off = end;
  }
  return Buffer.concat(parts);
}

/** True when a pixel is background (transparent or near-white). */
function isBackground(r: number, g: number, b: number, a: number): boolean {
  return a < 12 || (r > 243 && g > 243 && b > 243);
}

/**
 * Build the reflection slide from a clean white-bg product image.
 * @param productImage PNG/JPEG bytes of the clean studio shot
 * @returns PNG buffer (square)
 */
export async function buildReflectionSlide(
  productImage: Buffer,
  opts: { size?: number } = {},
): Promise<Buffer> {
  const S = opts.size ?? 1200;
  const img = await loadImage(sanitizePng(productImage));
  const W = img.width;
  const H = img.height;

  // 1. Read pixels to find the product bounding box.
  const probe = createCanvas(W, H);
  const pctx = probe.getContext("2d");
  pctx.drawImage(img, 0, 0);
  const { data } = pctx.getImageData(0, 0, W, H);

  let minX = W;
  let minY = H;
  let maxX = 0;
  let maxY = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (!isBackground(data[i], data[i + 1], data[i + 2], data[i + 3])) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  // Fallback: if detection failed (whole image blank/dark), use the full frame.
  if (maxX <= minX || maxY <= minY) {
    minX = 0;
    minY = 0;
    maxX = W - 1;
    maxY = H - 1;
  }
  const pw = maxX - minX + 1;
  const ph = maxY - minY + 1;

  // 2. Output canvas, white.
  const out = createCanvas(S, S);
  const o = out.getContext("2d");
  o.fillStyle = "#ffffff";
  o.fillRect(0, 0, S, S);

  // 3. Layout: product centered, its base resting at ~66% down the frame so the
  //    reflection has room below.
  const baseY = Math.round(S * 0.66);
  const topPad = Math.round(S * 0.09);
  const sideMargin = Math.round(S * 0.14);
  const maxProductH = baseY - topPad;
  const maxProductW = S - sideMargin * 2;
  const scale = Math.min(maxProductW / pw, maxProductH / ph);
  const dw = pw * scale;
  const dh = ph * scale;
  const dx = (S - dw) / 2;
  const dy = baseY - dh;

  o.drawImage(img, minX, minY, pw, ph, dx, dy, dw, dh);

  // 4. Reflection: mirror the product below the base, fading out quickly.
  const reflShown = Math.min(dh * 0.55, S - baseY - Math.round(S * 0.03));
  if (reflShown > 8) {
    const refl = createCanvas(Math.ceil(dw), Math.ceil(dh));
    const r = refl.getContext("2d");
    // Vertical flip: drawing into y∈[-dh,0] maps to screen y∈[0,dh], mirrored,
    // so screen-row 0 is the product's BASE row (seamless under the bottle).
    r.scale(1, -1);
    r.drawImage(img, minX, minY, pw, ph, 0, -dh, dw, dh);
    r.setTransform(1, 0, 0, 1, 0, 0);
    // Fade mask: ~30% opacity at the base → 0 by reflShown.
    r.globalCompositeOperation = "destination-in";
    const grad = r.createLinearGradient(0, 0, 0, reflShown);
    grad.addColorStop(0, "rgba(0,0,0,0.30)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    r.fillStyle = grad;
    r.fillRect(0, 0, Math.ceil(dw), Math.ceil(dh));
    o.drawImage(refl, dx, baseY);
  }

  // 5. Badge bottom-right, clipped to its inscribed circle (the source PNG is a
  //    circular mark on a black square — clipping drops the black corners).
  try {
    if (fs.existsSync(LOGO_PATH)) {
      const logo = await loadImage(LOGO_PATH);
      const ls = Math.round(S * 0.15);
      const lx = S - ls - Math.round(S * 0.05);
      const ly = S - ls - Math.round(S * 0.05);
      const rad = ls / 2;
      o.save();
      o.beginPath();
      o.arc(lx + rad, ly + rad, rad, 0, Math.PI * 2);
      o.closePath();
      o.clip();
      o.drawImage(logo, lx, ly, ls, ls);
      o.restore();
    }
  } catch {
    // badge is optional — never fail the slide over it
  }

  return out.toBuffer("image/png");
}
