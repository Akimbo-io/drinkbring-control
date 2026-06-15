/**
 * Blog cover compositing.
 *
 * The AI model (gpt-image-2) now generates a CLEAN photographic plate, no text,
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
 * Compose a finished blog cover from a clean AI plate.
 * @param baseImage  PNG/JPEG bytes of the generated photographic plate
 * @param title      article title (Bulgarian / Cyrillic supported)
 * @returns PNG buffer of the composited cover
 */
export async function composeBlogCover(
  baseImage: Buffer,
  title: string,
  opts: { width?: number; height?: number } = {},
): Promise<Buffer> {
  const W = opts.width ?? 1536;
  const H = opts.height ?? 1024;
  const family = ensureFont() ? FONT_FAMILY : "serif";

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");

  // 1. Background, cover-fit (fill the frame, centre-crop the overflow)
  const bg = await loadImage(baseImage);
  const scale = Math.max(W / bg.width, H / bg.height);
  const dw = bg.width * scale;
  const dh = bg.height * scale;
  ctx.drawImage(bg, (W - dw) / 2, (H - dh) / 2, dw, dh);

  // 2. Bottom scrim so white text reads on any photo
  const grad = ctx.createLinearGradient(0, H * 0.42, 0, H);
  grad.addColorStop(0, "rgba(12,16,28,0)");
  grad.addColorStop(1, "rgba(12,16,28,0.80)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // 3. Title, lower-left. Fit to <=3 lines and keep the right third clear
  //    for the badge so text and logo never collide.
  const padX = 76;
  const maxTextWidth = W * 0.62;
  const maxLines = 3;
  let size = 108;
  let lines: string[] = [];
  for (; size >= 60; size -= 4) {
    ctx.font = `600 ${size}px "${family}"`;
    lines = wrapLines(ctx, title, maxTextWidth);
    if (lines.length <= maxLines) break;
  }
  const lineHeight = size * 1.05;
  const blockH = lineHeight * lines.length;
  const bottomPad = 88;
  const topY = H - bottomPad - blockH;

  // gold rule above the title
  ctx.fillStyle = BRASS;
  ctx.fillRect(padX, topY - 30, 66, 4);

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
    if (fs.existsSync(LOGO_PATH)) {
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
