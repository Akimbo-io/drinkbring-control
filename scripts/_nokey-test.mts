/**
 * Test a "no-key" studio compose for CLEAR-GLASS bottles: a source already on a
 * white (or transparent) background is placed straight onto the white plate —
 * no background flood-fill (which eats see-through glass), no mirror. Just find
 * the bottle's bounding box, scale to the locked geometry, drop it on white,
 * stamp the badge. Preview montage only.
 */
import fs from "node:fs";
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
for (const f of ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"]) {
  if (fs.existsSync(f)) { GlobalFonts.registerFromPath(f, "Lbl"); break; }
}
const { drawBadge } = await import("../src/lib/badge");
const { looksLikeCheckerboard, stripCheckerboard } = await import("../src/lib/brand-logo");
const { sanitizePngForCanvas } = await import("../src/lib/png-sanitize");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;

const SIZE = 1254, MAXW = 0.70, TOP = 0.16, BASE = 0.80;
const LOGO = "public/brand/drinkbring-logo.png";

async function composeNoKey(srcBuf: Buffer): Promise<Buffer | null> {
  let src = await loadImage(sanitizePngForCanvas(srcBuf));
  // Fake-transparent PNG (checkerboard baked in) → key the checker back out.
  if (looksLikeCheckerboard(src)) src = await loadImage(stripCheckerboard(src));
  const w = src.width, h = src.height;
  if (w < 150 || h < 150) return null;
  const off = createCanvas(w, h); const octx = off.getContext("2d");
  octx.drawImage(src, 0, 0);
  const d = octx.getImageData(0, 0, w, h).data;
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
  const pad = Math.round(Math.min(w, h) * 0.01);
  const sx = Math.max(0, minX - pad), sy = Math.max(0, minY - pad);
  const bw = Math.min(w - sx, maxX - minX + 1 + 2 * pad);
  const bh = Math.min(h - sy, maxY - minY + 1 + 2 * pad);

  const cv = createCanvas(SIZE, SIZE); const ctx = cv.getContext("2d");
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, SIZE, SIZE);
  const sc = Math.min((SIZE * MAXW) / bw, (SIZE * (BASE - TOP)) / bh);
  const tw = bw * sc, th = bh * sc;
  const px = (SIZE - tw) / 2, py = SIZE * BASE - th;
  const contactY = py + th;

  // Contact mirror — a short, soft reflection so clear bottles match the opaque
  // studio slides. Reflect the (white-bg) crop flipped below the contact line,
  // then fade it with a white overlay: partly visible at the base, gone quickly.
  ctx.save();
  ctx.translate(0, contactY);
  ctx.scale(1, -1);
  ctx.drawImage(src, sx, sy, bw, bh, px, -th, tw, th);
  ctx.restore();
  const grad = ctx.createLinearGradient(0, contactY, 0, contactY + th);
  grad.addColorStop(0, "rgba(255,255,255,0.5)"); // reflection ~50% at the base
  grad.addColorStop(0.16, "rgba(255,255,255,1)"); // gone by ~16% of bottle height
  grad.addColorStop(1, "rgba(255,255,255,1)");
  ctx.fillStyle = grad;
  ctx.fillRect(px - 30, contactY, tw + 60, th);

  // Upright bottle, crisp, on top.
  ctx.drawImage(src, sx, sy, bw, bh, px, py, tw, th);
  if (fs.existsSync(LOGO)) drawBadge(ctx, await loadImage(LOGO), SIZE, SIZE, { avoidBusyCorner: false });
  return cv.toBuffer("image/png");
}

const srcs = JSON.parse(fs.readFileSync(".out/autofind-sources.json", "utf8"));
const TEST = [
  { sku: "24123", label: "Grey Goose" },
  { sku: "24042", label: "Ostoya" },
  { sku: "23596", label: "Sambuca Molinari" },
  { sku: "24041", label: "Debowa" },
];
const cells: Array<{ label: string; buf: Buffer | null }> = [];
for (const t of TEST) {
  let buf: Buffer | null = null;
  try {
    const r = await fetch(srcs[t.sku], { headers: { "user-agent": "Mozilla/5.0" } });
    if (r.ok) buf = await composeNoKey(Buffer.from(await r.arrayBuffer()));
  } catch {}
  cells.push({ label: `${t.sku} ${t.label}`, buf });
  console.log(`${t.sku} ${buf ? "ok" : "FAIL"}`);
}

const COLS = 2, CELL = 460, LABEL = 40, PAD = 12;
const rows = Math.ceil(cells.length / COLS);
const W = COLS * CELL + (COLS + 1) * PAD, H = rows * (CELL + LABEL) + (rows + 1) * PAD;
const cvv = createCanvas(W, H); const c = cvv.getContext("2d");
c.fillStyle = "#ececef"; c.fillRect(0, 0, W, H);
for (let i = 0; i < cells.length; i++) {
  const cx = PAD + (i % COLS) * (CELL + PAD), cy = PAD + Math.floor(i / COLS) * (CELL + LABEL + PAD);
  c.fillStyle = "#fff"; c.fillRect(cx, cy, CELL, CELL);
  if (cells[i].buf) { const img = await loadImage(cells[i].buf!); const s = Math.min(CELL / img.width, CELL / img.height); c.drawImage(img, cx + (CELL - img.width * s) / 2, cy + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
  c.fillStyle = "#111"; c.font = "bold 22px Lbl"; c.fillText(cells[i].label, cx + 4, cy + CELL + 27);
}
const key = "catalog/_review/sheet-nokey.png";
await sb.storage.from("media").upload(key, cvv.toBuffer("image/png"), { contentType: "image/png", upsert: true });
console.log(`\n🔗 ${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
