/**
 * Compose hand-picks from _serp-sheet2, merge into .out/fix43-sources.json.
 *   npx tsx scripts/_serp-pick2.mts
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

const map = JSON.parse(fs.readFileSync(".out/serp-map2.json", "utf8")) as Record<string, Array<{ idx: number; original: string }>>;
const PICKS: Array<{ sku: string; pick: number; label: string }> = [
  { sku: "24107", pick: 0, label: "Debowa Fire Ext" },
  { sku: "23831", pick: 0, label: "Debowa Military" },
  { sku: "24075", pick: 0, label: "Old St Andrews" },
  { sku: "24080", pick: 0, label: "Chivas 21 (Royal Salute)" },
  { sku: "23685", pick: 2, label: "Chivas 18" },
  { sku: "23764", pick: 2, label: "Crystal Head (clear)" },
  { sku: "23491", pick: 0, label: "Sake Misen Ginjo" },
];
const found: Record<string, string> = fs.existsSync(".out/fix43-sources.json") ? JSON.parse(fs.readFileSync(".out/fix43-sources.json", "utf8")) : {};
const cells: Array<{ label: string; buf: Buffer | null; ok: boolean }> = [];
for (const p of PICKS) {
  const entry = (map[p.sku] ?? []).find((e) => e.idx === p.pick);
  let buf: Buffer | null = null; const url = entry?.original ?? "";
  if (url) { try { const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" } }); if (r.ok) buf = await composeStudioNoKey(Buffer.from(await r.arrayBuffer())); } catch {} }
  if (buf && url) found[p.sku] = url; else delete found[p.sku];
  cells.push({ label: `${p.sku} ${p.label}`, buf, ok: !!buf });
  console.log(`${p.sku} #${p.pick} ${buf ? "ok  " + url.slice(0, 66) : "FAIL " + url.slice(0, 66)}`);
}
fs.writeFileSync(".out/fix43-sources.json", JSON.stringify(found, null, 2));

async function safeLoad(buf: Buffer) { try { return await loadImage(buf); } catch { try { return await loadImage(sanitizePngForCanvas(buf)); } catch { return null; } } }
const COLS = 4, CELL = 300, LABEL = 32, PAD = 10;
const rowsN = Math.ceil(cells.length / COLS);
const W = COLS * CELL + (COLS + 1) * PAD, H = rowsN * (CELL + LABEL) + (rowsN + 1) * PAD;
const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
ctx.fillStyle = "#ececef"; ctx.fillRect(0, 0, W, H);
for (let i = 0; i < cells.length; i++) {
  const cx = PAD + (i % COLS) * (CELL + PAD), cy = PAD + Math.floor(i / COLS) * (CELL + LABEL + PAD);
  ctx.fillStyle = cells[i].ok ? "#fff" : "#fdeaea"; ctx.fillRect(cx, cy, CELL, CELL);
  const img = cells[i].buf ? await safeLoad(cells[i].buf!) : null;
  if (img) { const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, cy + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
  else { ctx.fillStyle = "#b00020"; ctx.font = "bold 18px Lbl"; ctx.fillText("FAIL", cx + CELL / 2 - 30, cy + CELL / 2); }
  ctx.fillStyle = cells[i].ok ? "#111" : "#b00020"; ctx.font = "bold 16px Lbl"; ctx.fillText(cells[i].label.slice(0, 28), cx + 4, cy + CELL + 22);
}
const key = "catalog/_review/serp-picked2.png";
await sb.storage.from("media").upload(key, cv.toBuffer("image/png"), { contentType: "image/png", upsert: true });
console.log(`\n🔗 ${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
console.log(`ok: ${cells.filter((c) => c.ok).length}/${cells.length}`);
