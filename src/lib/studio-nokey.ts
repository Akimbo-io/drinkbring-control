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
import {
  drawContactShadow,
  placeSubject,
  setHighQuality,
  studioCanvasSize,
  studioGeometry,
} from "./studio-layout";

// Tall-bottle guides (unchanged). Wide subjects blend toward the shared
// frame-filling geometry in studio-layout.ts.
const MAXW = Number(process.env.CATALOG_STUDIO_MAXW ?? "0.70");
const TOP = Number(process.env.CATALOG_STUDIO_TOP ?? "0.16");
const BASE = Number(process.env.CATALOG_STUDIO_BASE ?? "0.80");
// Client rule (Oct 2026): the logo is the same size in the same place on every
// image, even over a frame-filling set. Opt back into corner-dodging with =1.
const BADGE_DODGE = process.env.CATALOG_STUDIO_BADGE_DODGE === "1"; // default OFF → pinned bottom-right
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

  // Wide subjects (gift sets, boxes, bottle + glasses) fill the frame; tall
  // bottles keep today's guides; in between blends. The canvas grows with the
  // source so a sharp photo keeps its detail instead of being squeezed to 1254.
  const geo = studioGeometry({ maxW: MAXW, top: TOP, base: BASE }, bw, bh);
  const SIZE = studioCanvasSize(bw, bh, geo);
  dbg?.(`crop ${bw}x${bh} aspect ${(bw / bh).toFixed(2)} wide ${geo.wide.toFixed(2)} canvas ${SIZE}`);

  const cv = createCanvas(SIZE, SIZE);
  const ctx = cv.getContext("2d");
  setHighQuality(ctx);
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, SIZE, SIZE);
  const { sc, tw, th, px, py } = placeSubject(bw, bh, SIZE, geo);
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
  const bleed = Math.round((30 * SIZE) / 1254);
  ctx.fillRect(px - bleed, contactY, tw + 2 * bleed, th);

  // Soft contact shadow at the base, for EVERY product (sets included): grounds
  // the subject so CLEAR glass (near-white, otherwise dissolves into the plate)
  // reads as a solid object. Drawn between the mirror and the upright subject,
  // anchored to the contact line so it can never float.
  // Width follows the FOOTPRINT (the widest solid row in the bottom 3% of the
  // crop), not the whole crop: a shouldered bottle or a bottle beside its box
  // otherwise gets a puddle far wider than what touches the plate.
  let footW = 0;
  for (let y = Math.max(sy, baseY - Math.round(bh * 0.03)); y <= baseY; y++) {
    if (solidCnt[y] > footW) footW = solidCnt[y];
  }
  const footPx = Math.max(tw * 0.35, Math.min(tw, (footW || span) * sc));
  drawContactShadow(ctx, px + tw / 2, contactY, footPx, th, SIZE);

  // Upright bottle, crisp, on top.
  ctx.drawImage(src, sx, sy, bw, bh, px, py, tw, th);
  if (fs.existsSync(LOGO)) drawBadge(ctx, await loadImage(LOGO), SIZE, SIZE, { avoidBusyCorner: BADGE_DODGE });
  return cv.toBuffer("image/png");
}
