/**
 * The DrinkBring badge, stamped bottom-right on every catalog slide.
 *
 * Geometry is measured off the shop's own product photography — the Le Contesse
 * Prosecco, Bombay Sapphire and Johnnie Walker listings all carry an identical
 * mark: visible diameter 21.7% of the frame, ~10% clear of both edges. Ours was
 * half that size at half the gap, which is what Frina flagged as "not visible
 * enough".
 *
 * DIAMETER/GAP below are the DRAWN values, calibrated so the mark MEASURES like
 * theirs: the artwork's outer ring is near-white, so a badge drawn at 26.8%
 * reads as ~21.7% of ink.
 *
 * Lived in three copies (both catalog slides and the brand slide) with the same
 * two magic numbers in each — one place now, so the next tweak can't half-land.
 */
import type { Image, SKRSContext2D } from "@napi-rs/canvas";

/** Drawn badge diameter, as a fraction of the frame's short side. */
export const BADGE_DIAMETER = 0.268;
/** Gap from the right and bottom edges, as a fraction of the short side. */
export const BADGE_GAP = 0.074;

/**
 * Luminance variance inside a square region already drawn on `ctx` — a cheap
 * "busyness" proxy. Flat background / soft bokeh scores near 0; a glass, props
 * or a bottle edge scores high (lots of light/dark transitions). Region is
 * clamped to the canvas so an off-by-a-pixel corner never throws.
 */
export function regionBusyness(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  size: number,
  width: number,
  height: number,
): number {
  const sx = Math.max(0, Math.min(x, width - 1));
  const sy = Math.max(0, Math.min(y, height - 1));
  const sw = Math.max(1, Math.min(size, width - sx));
  const sh = Math.max(1, Math.min(size, height - sy));
  const data = ctx.getImageData(sx, sy, sw, sh).data;
  let sum = 0;
  let sum2 = 0;
  let n = 0;
  // Sample ~every 7th pixel — plenty for a variance estimate, a fraction of the work.
  for (let i = 0; i < data.length; i += 4 * 7) {
    const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    sum += l;
    sum2 += l * l;
    n += 1;
  }
  if (n === 0) return 0;
  const mean = sum / n;
  return sum2 / n - mean * mean;
}

/**
 * Draw the badge bottom-right, clipped to the circle inscribed in the artwork's
 * square (the source PNG is a black square; the corners have to go).
 *
 * With `avoidBusyCorner` (used on the AI lifestyle scene, where the model places
 * the glass wherever it likes), the badge moves to the bottom-LEFT instead when
 * that corner is clearly calmer — so the mark never lands on top of the glass or
 * a prop. Bottom-right stays the default (the shop's own convention) and wins
 * every tie, so the clean studio / brand slides are unaffected.
 */
export function drawBadge(
  ctx: SKRSContext2D,
  logo: Image,
  width: number,
  height: number,
  opts: { avoidBusyCorner?: boolean } = {},
): void {
  const short = Math.min(width, height);
  const size = Math.round(short * BADGE_DIAMETER);
  const gap = Math.round(short * BADGE_GAP);
  const y = height - size - gap;
  const xRight = width - size - gap;
  let x = xRight;

  if (opts.avoidBusyCorner) {
    const xLeft = gap;
    const brBusy = regionBusyness(ctx, xRight, y, size, width, height);
    const blBusy = regionBusyness(ctx, xLeft, y, size, width, height);
    // Only leave the default corner when the left is decisively calmer, so a
    // marginal difference doesn't flip the brand mark around between renders.
    if (blBusy < brBusy * 0.7) x = xLeft;
  }

  const r = size / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + r, y + r, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  // The artwork is 800px and lands at ~1/3 of that: at @napi-rs/canvas's default
  // "low" filter that downscale aliases into a jagged, crunchy mark.
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(logo, x, y, size, size);
  ctx.restore();
}
