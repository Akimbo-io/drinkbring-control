/**
 * Shared layout + finishing for the СТУДИО slide, used by BOTH studio composers
 * (composeStudioNoKey in studio-nokey.ts and composeCleanStudio in
 * catalog-images.ts) so the two can never drift apart again.
 *
 * Three client decisions (Frina, Oct 2026) live here:
 *
 *  1. WIDE PRODUCTS FILL THE FRAME. Gift sets, wooden boxes, bottle + glasses
 *     used to be squeezed into the single-bottle guides (height-limited at the
 *     bottle's height, so a set ended up a small island in the middle). The
 *     trimmed subject's aspect ratio (w/h) now decides the geometry: a tall
 *     bottle keeps exactly today's guides, a wide subject gets a frame-filling
 *     box, and anything in between blends smoothly so a squat single bottle
 *     does not jump size because it crossed a hard threshold.
 *
 *  2. THE LOGO NEVER MOVES. The badge is always the same size in the same
 *     bottom-right spot (badge.ts), even when a frame-filling set reaches under
 *     it. No corner dodging on the studio slide.
 *
 *  3. EVERY PRODUCT GETS THE SOFT FADING SHADOW. drawContactShadow is the one
 *     contact shadow both composers draw, wide subjects included.
 *
 * Plus the quality fix: the output canvas is no longer pinned at 1254px. It
 * grows with the source (up to CATALOG_STUDIO_MAX_PX) so a sharp 2000px photo is
 * not thrown away down to an ~800px bottle, and all resampling uses the
 * high-quality filter (see setHighQuality).
 *
 * Every number is an env knob so Frina's next "a bit bigger" is a config change.
 */
import type { SKRSContext2D } from "@napi-rs/canvas";

function num(v: string | undefined, d: number): number {
  const n = Number(v);
  return Number.isFinite(n) && v !== undefined && v !== "" ? n : d;
}

/** Where the product sits on the square canvas, as fractions of its side. */
export type StudioGeometry = {
  /** Widest the subject may go. */
  maxW: number;
  /** Highest the subject's top may reach. */
  top: number;
  /** Lowest the subject's base may sit (the contact line when height-limited). */
  base: number;
  /**
   * Where a subject that is narrower-than-tall-enough to hit both guides sits
   * vertically inside [top, base]: 1 = standing on `base` (bottles, consistent
   * floor), 0.5 = centred. Wide sets sit a little below centre so the frame does
   * not end up with a big empty band above a flat box.
   */
  settle: number;
};

/** Aspect (w/h) at which a subject starts being treated as wide. A single
 *  bottle is ~0.25-0.45, squat bottles reach ~0.55; two bottles side by side or
 *  a bottle with its glasses is ~0.6+; boxes and sets are ~0.8-1.5. */
export const WIDE_FROM = num(process.env.CATALOG_STUDIO_WIDE_FROM, 0.58);
/** Aspect at which the full frame-filling geometry applies. */
export const WIDE_FULL = Math.max(WIDE_FROM + 0.01, num(process.env.CATALOG_STUDIO_WIDE_FULL, 0.85));

/** Frame-filling geometry for wide subjects ("like in the original photo"). */
export const WIDE_GEOMETRY: StudioGeometry = {
  maxW: Math.min(0.99, num(process.env.CATALOG_STUDIO_WIDE_MAXW, 0.92)),
  top: Math.max(0, num(process.env.CATALOG_STUDIO_WIDE_TOP, 0.06)),
  base: Math.min(0.99, num(process.env.CATALOG_STUDIO_WIDE_BASE, 0.87)),
  settle: Math.min(1, Math.max(0, num(process.env.CATALOG_STUDIO_WIDE_SETTLE, 0.6))),
};

/** Biggest the output canvas may grow to (px). The shop asks its CDN for 1920px
 *  renders, so anything past ~2000 is invisible and only costs bytes. */
export const STUDIO_MAX_PX = Math.max(1254, Math.round(num(process.env.CATALOG_STUDIO_MAX_PX, 2000)));
/** Smallest output canvas (px). The historical fixed size. */
export const STUDIO_MIN_PX = Math.min(STUDIO_MAX_PX, Math.max(600, Math.round(num(process.env.CATALOG_STUDIO_MIN_PX, 1254))));

/** 0 for a tall bottle, 1 for a fully wide subject, smooth in between. */
export function wideness(bw: number, bh: number): number {
  if (!(bw > 0) || !(bh > 0)) return 0;
  const a = bw / bh;
  const t = (a - WIDE_FROM) / (WIDE_FULL - WIDE_FROM);
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c); // smoothstep: no visible kink at either end
}

/** The geometry for a subject of crop size bw x bh, blending the composer's own
 *  tall-bottle guides toward the shared wide geometry. */
export function studioGeometry(
  tall: Omit<StudioGeometry, "settle">,
  bw: number,
  bh: number,
): StudioGeometry & { wide: number } {
  const t = wideness(bw, bh);
  const lerp = (a: number, b: number) => a + (b - a) * t;
  return {
    maxW: lerp(tall.maxW, WIDE_GEOMETRY.maxW),
    top: lerp(tall.top, WIDE_GEOMETRY.top),
    base: lerp(tall.base, WIDE_GEOMETRY.base),
    settle: lerp(1, WIDE_GEOMETRY.settle),
    wide: t,
  };
}

/**
 * Square output side for a crop of bw x bh under `geo`: big enough that the
 * subject is drawn at (close to) its native resolution, so a sharp source is
 * never thrown away, clamped to [STUDIO_MIN_PX, STUDIO_MAX_PX]. A small source
 * still lands on the minimum and is upscaled, as before (nothing to win there).
 */
export function studioCanvasSize(bw: number, bh: number, geo: StudioGeometry): number {
  const native = Math.max(bw / geo.maxW, bh / (geo.base - geo.top));
  return Math.round(Math.min(STUDIO_MAX_PX, Math.max(STUDIO_MIN_PX, Math.ceil(native))));
}

/**
 * Place a bw x bh crop on a size x size canvas: scale to fit the geometry box,
 * centre horizontally, and settle vertically (bottles stand on the base line,
 * wide sets sit a touch below centre of the box).
 */
export function placeSubject(
  bw: number,
  bh: number,
  size: number,
  geo: StudioGeometry,
): { sc: number; tw: number; th: number; px: number; py: number } {
  const boxH = size * (geo.base - geo.top);
  const sc = Math.min((size * geo.maxW) / bw, boxH / bh);
  const tw = bw * sc;
  const th = bh * sc;
  const px = (size - tw) / 2;
  const py = size * geo.top + (boxH - th) * geo.settle;
  return { sc, tw, th, px, py };
}

/** All resampling at the high-quality filter. @napi-rs/canvas defaults to
 *  "low" (bilinear, no mipmaps), which aliases a downscale (jagged label text,
 *  jagged badge) and blurs an upscale. */
export function setHighQuality(ctx: SKRSContext2D): void {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
}

/**
 * The soft, fading contact shadow: a radial ellipse anchored on the contact line,
 * three quarters hidden under the product, the rest bleeding sideways and a few
 * pixels into the mirror like real ambient occlusion. Width follows the
 * FOOTPRINT (what actually touches the plate), not the whole crop.
 *
 * Subtle by design: barely perceptible under an opaque bottle, decisive under
 * clear glass, and it grounds a flat gift box the same way.
 */
export function drawContactShadow(
  ctx: SKRSContext2D,
  cx: number,
  contactY: number,
  footPx: number,
  th: number,
  canvasSize: number,
): void {
  if (process.env.CATALOG_STUDIO_SHADOW === "0") return;
  const shW = footPx * 1.2;
  const shH = Math.max(18 * (canvasSize / 1254), th * 0.045);
  ctx.save();
  ctx.translate(cx, contactY - shH * 0.25);
  ctx.scale(shW / 2, shH / 2);
  const sg = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  sg.addColorStop(0, "rgba(28,24,18,0.22)");
  sg.addColorStop(0.45, "rgba(28,24,18,0.10)");
  sg.addColorStop(0.8, "rgba(28,24,18,0.03)");
  sg.addColorStop(1, "rgba(28,24,18,0)");
  ctx.fillStyle = sg;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
