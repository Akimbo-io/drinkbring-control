/**
 * "No-key" studio compose for product shots that ALREADY sit on a white or
 * transparent background (which is nearly every e-commerce PNG). Unlike
 * composeCleanStudio (which flood-fills the background out and so EATS clear
 * glass), this keeps the pixels untouched: find the bottle's bounding box,
 * scale to the locked studio geometry, drop it on a white plate, add a short
 * contact mirror, stamp the badge. Works for clear glass AND opaque bottles.
 *
 * Geometry is read from the same CATALOG_STUDIO_* env vars as catalog-images,
 * so the two stay in lockstep.
 */
import fs from "node:fs";
import { createCanvas, loadImage, type Image } from "@napi-rs/canvas";
import { sanitizePngForCanvas } from "./png-sanitize";
import { looksLikeCheckerboard, stripCheckerboard } from "./brand-logo";
import { drawBadge } from "./badge";
import { detectBaseLine } from "./studio-base";

const SIZE = 1254;
const MAXW = Number(process.env.CATALOG_STUDIO_MAXW ?? "0.70");
const TOP = Number(process.env.CATALOG_STUDIO_TOP ?? "0.16");
const BASE = Number(process.env.CATALOG_STUDIO_BASE ?? "0.80");
const BADGE_DODGE = process.env.CATALOG_STUDIO_BADGE_DODGE === "1"; // default OFF → pinned bottom-right
const SHADOW = process.env.CATALOG_STUDIO_SHADOW !== "0"; // default ON → soft contact shadow grounds the bottle
const LOGO = "public/brand/drinkbring-logo.png";

/** Compose a studio slide from a white-bg source. Returns null if no bottle found. */
export async function composeStudioNoKey(srcBuf: Buffer): Promise<Buffer | null> {
  let src: Image = await loadImage(sanitizePngForCanvas(srcBuf));
  // Fake-transparent PNG (checkerboard baked in) → key the checker back out.
  if (looksLikeCheckerboard(src)) src = await loadImage(stripCheckerboard(src));
  const w = src.width, h = src.height;
  if (w < 150 || h < 150) return null;

  const off = createCanvas(w, h);
  const octx = off.getContext("2d");
  octx.drawImage(src, 0, 0);
  const d = octx.getImageData(0, 0, w, h).data;
  // Only key off a droppable background — a near-white studio shot or a transparent
  // cutout. A photo/coloured background has no white plate to sit on, so return null
  // and let the caller fall back (composeCleanStudio bails the same way, then an AI
  // render). Mirrors composeCleanStudio's corner guard so the two agree on which
  // sources are "clean enough" for the free code path.
  const cornerAlpha0 = (cx: number, cy: number) => d[(cy * w + cx) * 4 + 3] < 16;
  const cornerBg = (cx: number, cy: number) => {
    const i = (cy * w + cx) * 4;
    return cornerAlpha0(cx, cy) || (d[i] >= 224 && d[i + 1] >= 224 && d[i + 2] >= 224);
  };
  const corners: Array<[number, number]> = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]];
  if (corners.filter(([cx, cy]) => cornerBg(cx, cy)).length < 3) return null;
  // content = opaque AND (not near-white OR coloured)
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (d[i + 3] < 24) continue;
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    if (lum >= 248 && chroma <= 12) continue; // near-white background
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  if (maxX < 0) return null;
  // True glass base: strip a baked-in reflection or shadow puddle so the
  // bottle is stood on its real bottom and the studio's own mirror and
  // contact shadow are drawn from a clean base. See studio-base.ts.
  const dbg = process.env.CATALOG_STUDIO_DEBUG ? (m: string) => console.error(`[nokey] ${m}`) : undefined;
  const { baseY, solidCnt, span } = detectBaseLine(d, w, { minX, maxX, minY, maxY }, dbg);
  const pad = Math.round(Math.min(w, h) * 0.01);
  const sx = Math.max(0, minX - pad), sy = Math.max(0, minY - pad); // pad top + sides
  const bw = Math.min(w - sx, maxX - minX + 1 + 2 * pad);
  const bh = baseY - sy + 1; // NO bottom pad: crop ends exactly on the glass base

  const cv = createCanvas(SIZE, SIZE);
  const ctx = cv.getContext("2d");
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, SIZE, SIZE);
  const sc = Math.min((SIZE * MAXW) / bw, (SIZE * (BASE - TOP)) / bh);
  const tw = bw * sc, th = bh * sc;
  const px = (SIZE - tw) / 2, py = SIZE * BASE - th;
  const contactY = py + th;

  // Contact mirror — short, soft reflection so clear bottles match the opaque
  // studio slides: reflect the crop below the contact line, fade with white.
  ctx.save();
  ctx.translate(0, contactY);
  ctx.scale(1, -1);
  ctx.drawImage(src, sx, sy, bw, bh, px, -th, tw, th);
  ctx.restore();
  const grad = ctx.createLinearGradient(0, contactY, 0, contactY + th);
  grad.addColorStop(0, "rgba(255,255,255,0.5)");
  grad.addColorStop(0.16, "rgba(255,255,255,1)");
  grad.addColorStop(1, "rgba(255,255,255,1)");
  ctx.fillStyle = grad;
  ctx.fillRect(px - 30, contactY, tw + 60, th);

  // Soft contact shadow at the base — grounds the bottle so CLEAR glass (which
  // is near-white and otherwise dissolves into the white plate) reads as a solid
  // object. Drawn between the mirror and the upright bottle, anchored to the
  // contact line so it can never float; the bottle sits over most of it,
  // leaving a natural ambient-occlusion smudge spreading sideways. Subtle by
  // design, barely perceptible under opaque bottles, decisive under clear ones.
  if (SHADOW) {
    // Width follows the FOOTPRINT (the widest solid row in the bottom 3% of the
    // crop), not the whole crop: a shouldered bottle or a bottle beside its box
    // otherwise gets a puddle far wider than what touches the plate.
    let footW = 0;
    for (let y = Math.max(sy, baseY - Math.round(bh * 0.03)); y <= baseY; y++) {
      if (solidCnt[y] > footW) footW = solidCnt[y];
    }
    const footPx = Math.max(tw * 0.35, Math.min(tw, (footW || span) * sc));
    const shW = footPx * 1.2, shH = Math.max(18, th * 0.045);
    ctx.save();
    // three quarters of the ellipse hides under the bottle; the rest bleeds a
    // few pixels into the mirror, which is what a real contact shadow does
    ctx.translate(px + tw / 2, contactY - shH * 0.25);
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

  // Upright bottle, crisp, on top.
  ctx.drawImage(src, sx, sy, bw, bh, px, py, tw, th);
  if (fs.existsSync(LOGO)) drawBadge(ctx, await loadImage(LOGO), SIZE, SIZE, { avoidBusyCorner: BADGE_DODGE });
  return cv.toBuffer("image/png");
}
