/**
 * OLD vs NEW studio compose, same source, side by side, so we can SEE where each
 * wins before changing any default:
 *   OLD = composeCleanStudio  (flood-fills the background out; eats clear glass)
 *   NEW = composeStudioNoKey  (keeps the pixels; flush mirror; clear glass safe)
 * Two columns per product row. Preview montage only, no batch write.
 *
 *   npx tsx scripts/_compare-old-new.mts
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
for (const f of ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"]) {
  if (fs.existsSync(f)) { GlobalFonts.registerFromPath(f, "Lbl"); break; }
}
const { composeCleanStudio } = await import("../src/lib/catalog-images");
const { composeStudioNoKey } = await import("../src/lib/studio-nokey");
const { sanitizePngForCanvas } = await import("../src/lib/png-sanitize");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;

const autofind: Record<string, string> = JSON.parse(fs.readFileSync(".out/autofind-sources.json", "utf8"));
const SOURCES: Record<string, string> = { ...autofind };
if (fs.existsSync(".out/clean-sources.json")) Object.assign(SOURCES, JSON.parse(fs.readFileSync(".out/clean-sources.json", "utf8")));
SOURCES["24550"] = "https://static.winestreet.ru/off-line/goods_file/305477/file_L.webp";

// Curated spread: clear glass (where OLD smears) + opaque (where OLD is fine).
const ITEMS: Array<{ sku: string; label: string; kind: string }> = [
  { sku: "24123", label: "Grey Goose", kind: "прозрачно стъкло" },
  { sku: "24042", label: "Ostoya", kind: "прозрачно стъкло" },
  { sku: "23596", label: "Sambuca Molinari", kind: "прозрачно стъкло" },
  { sku: "24559", label: "Gin Mare", kind: "прозрачно стъкло" },
  { sku: "23987", label: "Koskenkorva", kind: "прозрачно стъкло" },
  { sku: "24550", label: "Tenjaku Cherry", kind: "прозрачно стъкло" },
  { sku: "23468", label: "Macallan Rare Cask", kind: "плътна бутилка" },
  { sku: "651", label: "Camus VSOP", kind: "плътна бутилка" },
  { sku: "23797", label: "Patron Anejo", kind: "плътна бутилка" },
  { sku: "23799", label: "Woodford Batch", kind: "плътна бутилка" },
];

async function safeLoad(buf: Buffer) { try { return await loadImage(buf); } catch { try { return await loadImage(sanitizePngForCanvas(buf)); } catch { return null; } } }

const CELL = 380, PADX = 12, PADY = 12, TOPLABEL = 30, ROWLABEL = 30;
const COLW = CELL, ROWH = TOPLABEL + CELL + ROWLABEL + PADY;
const W = PADX * 3 + COLW * 2;
const H = PADY + ITEMS.length * ROWH;
const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
ctx.fillStyle = "#e9e9ee"; ctx.fillRect(0, 0, W, H);

for (let i = 0; i < ITEMS.length; i++) {
  const it = ITEMS[i];
  const src = SOURCES[it.sku];
  let raw: Buffer | null = null;
  try { raw = src ? (src.startsWith("http") ? Buffer.from(await (await fetch(src, { headers: { "user-agent": "Mozilla/5.0" } })).arrayBuffer()) : fs.readFileSync(src)) : null; } catch {}
  let oldBuf: Buffer | null = null, newBuf: Buffer | null = null;
  if (raw) { try { oldBuf = await composeCleanStudio(raw); } catch {} try { newBuf = await composeStudioNoKey(raw); } catch {} }

  const cy = PADY + i * ROWH;
  ctx.fillStyle = "#111"; ctx.font = "bold 20px Lbl";
  ctx.fillText(`${it.label}  ·  ${it.kind}`, PADX, cy + 21);

  const cells = [{ buf: oldBuf, tag: "СТАР метод", note: oldBuf ? "" : "връща нищо (не е бял фон)" }, { buf: newBuf, tag: "НОВ метод", note: newBuf ? "" : "—" }];
  for (let c = 0; c < 2; c++) {
    const cx = PADX + c * (COLW + PADX);
    const yy = cy + TOPLABEL;
    ctx.fillStyle = "#fff"; ctx.fillRect(cx, yy, CELL, CELL);
    const img = cells[c].buf ? await safeLoad(cells[c].buf!) : null;
    if (img) { const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, cy + TOPLABEL + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
    else { ctx.fillStyle = "#b00020"; ctx.font = "16px Lbl"; ctx.fillText(cells[c].note, cx + 20, yy + CELL / 2); }
    ctx.fillStyle = c === 0 ? "#8a6d00" : "#0a7d2c"; ctx.font = "bold 16px Lbl";
    ctx.fillText(cells[c].tag, cx + 4, yy + CELL + 22);
  }
}
const key = "catalog/_review/compare-old-new.png";
await sb.storage.from("media").upload(key, cv.toBuffer("image/png"), { contentType: "image/png", upsert: true });
console.log(`🔗 ${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
