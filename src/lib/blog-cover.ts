/**
 * Blog cover compositing.
 *
 * The AI model (kie.ai by default, gpt-image-2 when switched) generates a CLEAN
 * photographic plate, no text,
 * no logo. We composite the rest ourselves so we keep full typographic control:
 *   - the article title in Cormorant Garamond (bundled font, Cyrillic-capable)
 *   - a short gold rule above the title (brand brass)
 *   - the DrinkBring logo badge in the bottom-right corner
 *   - a soft bottom scrim so white text stays legible on any photo
 *
 * Baking text with a real font file (instead of the model's own lettering) gives
 * a consistent, on-brand look on every cover and lets us drop in the actual logo
 * reliably, which a generation prompt can never guarantee.
 */
import { createCanvas, loadImage, GlobalFonts, type SKRSContext2D } from "@napi-rs/canvas";
import path from "node:path";
import fs from "node:fs";
import { sanitizePngForCanvas } from "@/lib/png-sanitize";

const FONT_PATH = path.join(process.cwd(), "src/assets/fonts/CormorantGaramond.ttf");
const LOGO_PATH = path.join(process.cwd(), "public/brand/drinkbring-logo.png");
const FONT_FAMILY = "Cormorant Garamond";
const BRASS = "#c79a52"; // brand gold, matches BrandMark gradient

let fontRegistered = false;
function ensureFont(): boolean {
  if (fontRegistered) return true;
  try {
    if (fs.existsSync(FONT_PATH)) {
      GlobalFonts.registerFromPath(FONT_PATH, FONT_FAMILY);
      fontRegistered = true;
    }
  } catch {
    // fall back to a generic serif if registration fails — never block a cover
  }
  return fontRegistered;
}

/** Greedy word-wrap against the currently-set ctx.font. */
function wrapLines(ctx: SKRSContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const trial = cur ? `${cur} ${w}` : w;
    if (!cur || ctx.measureText(trial).width <= maxWidth) {
      cur = trial;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/**
 * A catalog product photo as an article hero: the bottle centred on a white
 * plate in the AI heroes' 3:2 shape, so a square or tall product shot does not
 * become a 720px-tall picture inside the article. Shop photos are shot on
 * white, so the plate blends into the photo's own background. Small photos are
 * enlarged at most 1.6x (more looks blurry); they just sit smaller on the plate.
 */
export async function composeProductPlate(
  baseImage: Buffer,
  opts: { width?: number; height?: number } = {},
): Promise<Buffer> {
  const W = opts.width ?? 1536;
  const H = opts.height ?? 1024;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  const img = await loadImage(sanitizePngForCanvas(baseImage));
  const scale = Math.min((W * 0.9) / img.width, (H * 0.9) / img.height, 1.6);
  const dw = img.width * scale;
  const dh = img.height * scale;
  ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
  return canvas.toBuffer("image/png");
}

/** The part of a product photo that is not white or transparent background,
 *  with a small margin; the whole image when nothing stands out. */
function contentBox(img: Awaited<ReturnType<typeof loadImage>>): { x: number; y: number; w: number; h: number } {
  const w = img.width;
  const h = img.height;
  const c = createCanvas(w, h);
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, w, h).data;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (px[i + 3] < 16 || (px[i] > 240 && px[i + 1] > 240 && px[i + 2] > 240)) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return { x: 0, y: 0, w, h };
  const pad = Math.round(Math.max(w, h) * 0.015);
  const x = Math.max(0, x0 - pad);
  const y = Math.max(0, y0 - pad);
  return { x, y, w: Math.min(w, x1 + pad + 1) - x, h: Math.min(h, y1 + pad + 1) - y };
}

/**
 * Compose a finished blog cover from a clean AI plate.
 * @param baseImage  PNG/JPEG bytes of the generated photographic plate
 * @param title      article title (Bulgarian / Cyrillic supported)
 * @returns PNG buffer of the composited cover
 */
export async function composeBlogCover(
  baseImage: Buffer,
  title: string,
  opts: {
    width?: number;
    height?: number;
    /** A catalog product photo, not an AI plate: the whole bottle is fitted
     *  into the right half on white (cover-fit cropped its top and bottom), and
     *  no badge is added because shop photos already carry the DrinkBring one
     *  (two badges overlapped on draft 38, Nov 2026). */
    productPhoto?: boolean;
  } = {},
): Promise<Buffer> {
  const W = opts.width ?? 1536;
  const H = opts.height ?? 1024;
  const family = ensureFont() ? FONT_FAMILY : "serif";

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");

  // 1. Background, cover-fit (fill the frame, centre-crop the overflow).
  //    Sanitise first: gpt-image-2 PNGs carry a C2PA `caBX` chunk that the pinned
  //    @napi-rs/canvas decoder rejects ("Invalid SVG image"). Without this the
  //    whole composite throws and the caller ships the bare, text-less plate.
  const bg = await loadImage(sanitizePngForCanvas(baseImage));
  if (opts.productPhoto) {
    // Contain-fit into the right zone (x 52-96%, y 6-94%), centred there.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);
    const boxX = W * 0.52;
    const boxW = W * 0.44;
    const boxY = H * 0.06;
    const boxH = H * 0.88;
    // Shop photos are squares with wide white margins (Pitars: the bottle is
    // 486 of 900 px wide), so fit the trimmed content, not the whole square.
    const c = contentBox(bg);
    const scale = Math.min(boxW / c.w, boxH / c.h, 1.6);
    const dw = c.w * scale;
    const dh = c.h * scale;
    ctx.drawImage(bg, c.x, c.y, c.w, c.h, boxX + (boxW - dw) / 2, boxY + (boxH - dh) / 2, dw, dh);
  } else {
    const scale = Math.max(W / bg.width, H / bg.height);
    const dw = bg.width * scale;
    const dh = bg.height * scale;
    ctx.drawImage(bg, (W - dw) / 2, (H - dh) / 2, dw, dh);
  }

  // 2. Left-side scrim so the title reads on the empty half while the subject
  //    (kept on the right by the generation prompt) stays clear and untouched.
  const grad = ctx.createLinearGradient(0, 0, W * 0.62, 0);
  grad.addColorStop(0, "rgba(11,15,26,0.86)");
  grad.addColorStop(0.55, "rgba(11,15,26,0.46)");
  grad.addColorStop(1, "rgba(11,15,26,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // 3. Title in the LEFT empty zone, vertically centred. Width is capped to the
  //    left ~46% so it never crosses into the subject on the right.
  const padX = 84;
  const maxTextWidth = W * 0.46;
  const maxLines = 4;
  let size = 112;
  let lines: string[] = [];
  for (; size >= 50; size -= 4) {
    ctx.font = `600 ${size}px "${family}"`;
    lines = wrapLines(ctx, title, maxTextWidth);
    if (lines.length <= maxLines) break;
  }
  const lineHeight = size * 1.08;
  const blockH = lineHeight * lines.length;
  // Centre the text block, nudged slightly above the optical middle.
  const topY = Math.max(96, (H - blockH) / 2 - H * 0.04);

  // gold rule above the title
  ctx.fillStyle = BRASS;
  ctx.fillRect(padX, topY - 34, 66, 4);

  // title lines
  ctx.font = `600 ${size}px "${family}"`;
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#FFFFFF";
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 2;
  let y = topY + size * 0.82;
  for (const line of lines) {
    ctx.fillText(line, padX, y);
    y += lineHeight;
  }
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  // 4. Logo badge, bottom-right. The source PNG is a circular mark on a black
  //    square, so clip to the inscribed circle — the black corners drop out and
  //    it reads as a clean badge on any background. (optional, never fail over it)
  try {
    if (!opts.productPhoto && fs.existsSync(LOGO_PATH)) {
      const logo = await loadImage(LOGO_PATH);
      const logoSize = 158;
      const lx = W - logoSize - 56;
      const ly = H - logoSize - 56;
      const r = logoSize / 2;
      ctx.save();
      ctx.beginPath();
      ctx.arc(lx + r, ly + r, r, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(logo, lx, ly, logoSize, logoSize);
      ctx.restore();
    }
  } catch {
    // badge is optional
  }

  return canvas.toBuffer("image/png");
}
