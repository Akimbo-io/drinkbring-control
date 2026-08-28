/**
 * Before/after montage of the 41 re-fixed slides: current shop image (СЕГА) next
 * to the new fixed one (НОВ), per product. Read-only preview.
 *   npx tsx scripts/_before-after.mts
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
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
for (const f of ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"]) { if (fs.existsSync(f)) { GlobalFonts.registerFromPath(f, "Lbl"); break; } }
const { composeStudioNoKey } = await import("../src/lib/studio-nokey");
const { sanitizePngForCanvas } = await import("../src/lib/png-sanitize");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";

const sources = JSON.parse(fs.readFileSync(".out/fix43-sources.json", "utf8")) as Record<string, string>;
const bad = JSON.parse(fs.readFileSync(".out/scan-190-bad.json", "utf8")) as Array<{ sku: string; name: string }>;
const nameOf: Record<string, string> = {}; for (const b of bad) nameOf[b.sku] = b.name;

const { data: batch } = await sb.from("catalog_review_batches").select("state").eq("id", BATCH_ID).single();
// deno-lint-ignore no-explicit-any
const rows: any[] = (batch as any).state.rows ?? [];
const curUrl: Record<string, string> = {};
for (const r of rows) if (r.sku && r.imageSlots?.clean) curUrl[r.sku] = r.imageSlots.clean;

async function fetchBuf(u?: string) { if (!u) return null; try { const r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0" } }); return r.ok ? Buffer.from(await r.arrayBuffer()) : null; } catch { return null; } }
async function safeLoad(buf: Buffer) { try { return await loadImage(buf); } catch { try { return await loadImage(sanitizePngForCanvas(buf)); } catch { return null; } } }

const skus = Object.keys(sources);
type Unit = { sku: string; before: Buffer | null; after: Buffer | null };
const units: Unit[] = [];
for (const sku of skus) {
  const before = await fetchBuf(curUrl[sku]);
  const raw = await fetchBuf(sources[sku]);
  const after = raw ? await composeStudioNoKey(raw) : null;
  units.push({ sku, before, after });
  console.log(`${sku} ${after ? "ok" : "after-fail"}`);
}

const CELL = 175, GAP = 4, ULABEL = 30, PAD = 14, UNITS_PER_ROW = 4;
const unitW = CELL * 2 + GAP;
const rowH = 20 + CELL + ULABEL;
const rowsN = Math.ceil(units.length / UNITS_PER_ROW);
const W = PAD + UNITS_PER_ROW * (unitW + PAD);
const H = PAD + rowsN * (rowH + PAD);
const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
ctx.fillStyle = "#e9e9ee"; ctx.fillRect(0, 0, W, H);
for (let i = 0; i < units.length; i++) {
  const ux = PAD + (i % UNITS_PER_ROW) * (unitW + PAD);
  const uy = PAD + Math.floor(i / UNITS_PER_ROW) * (rowH + PAD);
  // tags
  ctx.fillStyle = "#b00020"; ctx.font = "bold 12px Lbl"; ctx.fillText("СЕГА", ux + 2, uy + 14);
  ctx.fillStyle = "#0a7d2c"; ctx.fillText("НОВ", ux + CELL + GAP + 2, uy + 14);
  const halves = [units[i].before, units[i].after];
  for (let h = 0; h < 2; h++) {
    const hx = ux + h * (CELL + GAP), hy = uy + 20;
    ctx.fillStyle = "#fff"; ctx.fillRect(hx, hy, CELL, CELL);
    const img = halves[h] ? await safeLoad(halves[h]!) : null;
    if (img) { const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, hx + (CELL - img.width * s) / 2, hy + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
    else { ctx.fillStyle = "#ccc"; ctx.font = "12px Lbl"; ctx.fillText("—", hx + CELL / 2, hy + CELL / 2); }
  }
  ctx.fillStyle = "#111"; ctx.font = "bold 13px Lbl";
  ctx.fillText(`${units[i].sku} ${(nameOf[units[i].sku] ?? "").slice(0, 26)}`, ux + 2, uy + 20 + CELL + 19);
}
const key = "catalog/_review/before-after-41.png";
await sb.storage.from("media").upload(key, cv.toBuffer("image/png"), { contentType: "image/png", upsert: true });
console.log(`\n🔗 ${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
