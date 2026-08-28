/**
 * Demo: fix 1-2 of the still-bad slides and show CURRENT vs FIXED side by side,
 * so we can decide if the 43-pass is worth it. Re-source (strict single-bottle
 * gate) + compose (new no-key). Preview montage only, no batch write.
 *   npx tsx scripts/_fix-demo.mts
 */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
process.env.CATALOG_STUDIO_MAXW ??= "0.70";
process.env.CATALOG_STUDIO_TOP ??= "0.16";
process.env.CATALOG_STUDIO_BASE ??= "0.80";
process.env.CATALOG_STUDIO_BADGE_DODGE ??= "0";
process.env.CATALOG_SOURCE_GATE_BUDGET = "16"; // look past box shots

import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
for (const f of ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"]) { if (fs.existsSync(f)) { GlobalFonts.registerFromPath(f, "Lbl"); break; } }
const { findProductSourceImage } = await import("../src/lib/image-search");
const { composeStudioNoKey } = await import("../src/lib/studio-nokey");
const { sanitizePngForCanvas } = await import("../src/lib/png-sanitize");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";

const DEMO: Array<{ sku: string; q: string; cat: string; label: string }> = [
  { sku: "1174", q: "Chivas Regal 12 year blended scotch whisky", cat: "whisky", label: "Chivas Regal 12 (кутия)" },
  { sku: "24551", q: "Olmeca Blanco tequila", cat: "tequila", label: "Olmeca Blanco (прозрачно)" },
];

const { data: batch } = await sb.from("catalog_review_batches").select("state").eq("id", BATCH_ID).single();
// deno-lint-ignore no-explicit-any
const rows: any[] = (batch as any).state.rows ?? [];
const curUrl: Record<string, string> = {};
for (const r of rows) if (r.sku && r.imageSlots?.clean) curUrl[r.sku] = r.imageSlots.clean;

async function safeLoad(buf: Buffer) { try { return await loadImage(buf); } catch { try { return await loadImage(sanitizePngForCanvas(buf)); } catch { return null; } } }
async function fetchBuf(u?: string) { if (!u) return null; try { const r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0" } }); return r.ok ? Buffer.from(await r.arrayBuffer()) : null; } catch { return null; } }

const pairs: Array<{ label: string; cur: Buffer | null; fixed: Buffer | null; src: string }> = [];
for (const d of DEMO) {
  const cur = await fetchBuf(curUrl[d.sku]);
  let fixed: Buffer | null = null; let src = "";
  try { const u = await findProductSourceImage(d.q, d.cat); if (u) { src = u; const raw = await fetchBuf(u); if (raw) fixed = await composeStudioNoKey(raw); } } catch {}
  pairs.push({ label: d.label, cur, fixed, src });
  console.log(`${d.sku} ${fixed ? "fixed  " + src.slice(0, 70) : "fix FAILED"}`);
}

const CELL = 420, PADX = 12, TOP = 30, ROWLBL = 26, PADY = 14;
const ROWH = TOP + CELL + ROWLBL + PADY;
const W = PADX * 3 + CELL * 2, H = PADY + pairs.length * ROWH;
const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
ctx.fillStyle = "#e9e9ee"; ctx.fillRect(0, 0, W, H);
for (let i = 0; i < pairs.length; i++) {
  const cy = PADY + i * ROWH;
  ctx.fillStyle = "#111"; ctx.font = "bold 20px Lbl"; ctx.fillText(pairs[i].label, PADX, cy + 21);
  const cols = [{ buf: pairs[i].cur, tag: "СЕГА (в сайта)", col: "#b00020" }, { buf: pairs[i].fixed, tag: "ПОПРАВЕНО", col: "#0a7d2c" }];
  for (let c = 0; c < 2; c++) {
    const cx = PADX + c * (CELL + PADX), yy = cy + TOP;
    ctx.fillStyle = "#fff"; ctx.fillRect(cx, yy, CELL, CELL);
    const img = cols[c].buf ? await safeLoad(cols[c].buf!) : null;
    if (img) { const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, yy + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
    else { ctx.fillStyle = "#999"; ctx.font = "15px Lbl"; ctx.fillText("—", cx + CELL / 2, yy + CELL / 2); }
    ctx.fillStyle = cols[c].col; ctx.font = "bold 17px Lbl"; ctx.fillText(cols[c].tag, cx + 4, yy + CELL + 20);
  }
}
const key = "catalog/_review/fix-demo.png";
await sb.storage.from("media").upload(key, cv.toBuffer("image/png"), { contentType: "image/png", upsert: true });
console.log(`\n🔗 ${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
