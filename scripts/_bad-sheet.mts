/**
 * Montage of the 43 still-bad CURRENT clean slides (from _scan-190) with names,
 * so we can eyeball scope + catch false positives before fixing. Read-only.
 *   npx tsx scripts/_bad-sheet.mts
 */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
for (const f of ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"]) { if (fs.existsSync(f)) { GlobalFonts.registerFromPath(f, "Lbl"); break; } }
const { sanitizePngForCanvas } = await import("../src/lib/png-sanitize");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";

const bad: Array<{ sku: string; name: string }> = JSON.parse(fs.readFileSync(".out/scan-190-bad.json", "utf8"));
const { data: batch } = await sb.from("catalog_review_batches").select("state").eq("id", BATCH_ID).single();
// deno-lint-ignore no-explicit-any
const rows: any[] = (batch as any).state.rows ?? [];
const urlOf: Record<string, string> = {};
for (const r of rows) if (r.sku && r.imageSlots?.clean) urlOf[r.sku] = r.imageSlots.clean;

async function safeLoad(buf: Buffer) { try { return await loadImage(buf); } catch { try { return await loadImage(sanitizePngForCanvas(buf)); } catch { return null; } } }
const cells: Array<{ sku: string; name: string; buf: Buffer | null }> = [];
for (const b of bad) {
  let buf: Buffer | null = null; const u = urlOf[b.sku];
  if (u) { try { const rr = await fetch(u, { headers: { "user-agent": "Mozilla/5.0" } }); if (rr.ok) buf = Buffer.from(await rr.arrayBuffer()); } catch {} }
  cells.push({ sku: b.sku, name: b.name, buf });
}
const COLS = 6, CELL = 250, LABEL = 34, PAD = 8;
const rowsN = Math.ceil(cells.length / COLS);
const W = COLS * CELL + (COLS + 1) * PAD, H = rowsN * (CELL + LABEL) + (rowsN + 1) * PAD;
const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
ctx.fillStyle = "#2a1a1a"; ctx.fillRect(0, 0, W, H);
for (let i = 0; i < cells.length; i++) {
  const cx = PAD + (i % COLS) * (CELL + PAD), cy = PAD + Math.floor(i / COLS) * (CELL + LABEL + PAD);
  ctx.fillStyle = "#fff"; ctx.fillRect(cx, cy, CELL, CELL);
  const img = cells[i].buf ? await safeLoad(cells[i].buf!) : null;
  if (img) { const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, cy + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
  else { ctx.fillStyle = "#eee"; ctx.font = "13px Lbl"; ctx.fillText("няма", cx + 100, cy + CELL / 2); }
  ctx.fillStyle = "#ffb3b3"; ctx.font = "bold 15px Lbl"; ctx.fillText(cells[i].sku, cx + 4, cy + CELL + 16);
  ctx.fillStyle = "#ddd"; ctx.font = "11px Lbl"; ctx.fillText(cells[i].name.slice(0, 30), cx + 4, cy + CELL + 30);
}
const key = "catalog/_review/still-bad-43.png";
await sb.storage.from("media").upload(key, cv.toBuffer("image/png"), { contentType: "image/png", upsert: true });
console.log(`🔗 ${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
