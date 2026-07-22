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
 * Draw the badge bottom-right, clipped to the circle inscribed in the artwork's
 * square (the source PNG is a black square; the corners have to go).
 */
export function drawBadge(ctx: SKRSContext2D, logo: Image, width: number, height: number): void {
  const short = Math.min(width, height);
  const size = Math.round(short * BADGE_DIAMETER);
  const gap = Math.round(short * BADGE_GAP);
  const x = width - size - gap;
  const y = height - size - gap;
  const r = size / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + r, y + r, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(logo, x, y, size, size);
  ctx.restore();
}
