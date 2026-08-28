/**
 * Compose a batch of studio slides from a JOBS file at the locked geometry, to a
 * PREVIEW montage only (never overwrites live <sku>-clean.png). Code path only;
 * a source the white-key can't handle (clear glass, coloured background) comes
 * back null and is shown as "NEEDS AI / RE-SOURCE" so we know to route it.
 *
 *   JOBS=.out/preview-jobs.json OUTKEY=catalog/_review/sheet-auto.png npx tsx scripts/_compose-preview.mts
 */
import fs from "node:fs";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
process.env.CATALOG_STUDIO_MAXW ??= "0.70";
process.env.CATALOG_STUDIO_TOP ??= "0.16";
process.env.CATALOG_STUDIO_BASE ??= "0.80";
process.env.CATALOG_STUDIO_BADGE_DODGE ??= "0";

import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
for (const f of ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"]) {
  if (fs.existsSync(f)) { GlobalFonts.registerFromPath(f, "Lbl"); break; }
}
const { composeCleanStudio } = await import("../src/lib/catalog-images");
const { sanitizePngForCanvas } = await import("../src/lib/png-sanitize");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;

const JOBS: Array<{ sku: string; label: string; url: string }> = JSON.parse(
  fs.readFileSync(process.env.JOBS ?? ".out/preview-jobs.json", "utf8"),
);
const OUTKEY = process.env.OUTKEY ?? "catalog/_review/sheet-auto.png";

async function grab(url: string): Promise<Buffer | null> {
  try {
    const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" } });
    if (!r.ok) return null;
    return Buffer.from(await r.arrayBuffer());
  } catch { return null; }
}

const cells: Array<{ label: string; buf: Buffer | null; bad: boolean }> = [];
for (const j of JOBS) {
  const src = await grab(j.url);
  let out: Buffer | null = null;
  if (src) { try { out = await composeCleanStudio(src); } catch { out = null; } }
  cells.push({ label: `${j.sku} ${j.label}`, buf: out, bad: !out });
  console.log(`${j.sku} ${out ? "ok" : "FAIL (clear/coloured bg → AI or re-source)"}`);
}

const COLS = 3, CELL = 400, LABEL = 40, PAD = 12;
const rows = Math.ceil(cells.length / COLS);
const W = COLS * CELL + (COLS + 1) * PAD, H = rows * (CELL + LABEL) + (rows + 1) * PAD;
const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
ctx.fillStyle = "#ececef"; ctx.fillRect(0, 0, W, H);
for (let i = 0; i < cells.length; i++) {
  const cx = PAD + (i % COLS) * (CELL + PAD);
  const cy = PAD + Math.floor(i / COLS) * (CELL + LABEL + PAD);
  ctx.fillStyle = "#fff"; ctx.fillRect(cx, cy, CELL, CELL);
  const c = cells[i];
  if (c.buf) {
    let img; try { img = await loadImage(c.buf); } catch { try { img = await loadImage(sanitizePngForCanvas(c.buf)); } catch { img = null; } }
    if (img) { const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, cy + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
  } else {
    ctx.fillStyle = "#fdeaea"; ctx.fillRect(cx, cy, CELL, CELL);
    ctx.fillStyle = "#b00020"; ctx.font = "20px Lbl"; ctx.fillText("NEEDS AI / RE-SOURCE", cx + 40, cy + CELL / 2);
  }
  ctx.fillStyle = c.bad ? "#b00020" : "#111"; ctx.font = "bold 21px Lbl";
  ctx.fillText(c.label.slice(0, 30), cx + 4, cy + CELL + 27);
}
await sb.storage.from("media").upload(OUTKEY, cv.toBuffer("image/png"), { contentType: "image/png", upsert: true });
console.log(`\n🔗 ${sb.storage.from("media").getPublicUrl(OUTKEY).data.publicUrl}?v=${Date.now()}`);
