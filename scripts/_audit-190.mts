/**
 * Contact sheet of the CURRENT studio (clean) image for every product in the
 * batch, so we can eyeball which are still bad (smeared clear glass, box, wrong
 * bottle) beyond the 54 already fixed. Read-only.
 *
 *   npx tsx scripts/_audit-190.mts
 */
import fs from "node:fs";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
for (const f of ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"]) {
  if (fs.existsSync(f)) { GlobalFonts.registerFromPath(f, "Lbl"); break; }
}
const { sanitizePngForCanvas } = await import("../src/lib/png-sanitize");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";

const { data: batch } = await sb.from("catalog_review_batches").select("state").eq("id", BATCH_ID).single();
// deno-lint-ignore no-explicit-any
const rows: any[] = (batch as any).state.rows ?? [];
console.log(`${rows.length} rows`);

const studioUrls = JSON.parse(fs.readFileSync(".out/studio-urls.json", "utf8")) as Record<string, string>;
const FIXED = new Set(Object.keys(studioUrls));

async function safeLoad(buf: Buffer) { try { return await loadImage(buf); } catch { try { return await loadImage(sanitizePngForCanvas(buf)); } catch { return null; } } }

type Cell = { sku: string; buf: Buffer | null; fixed: boolean };
const cells: Cell[] = [];
for (const r of rows) {
  const url: string | undefined = r.imageSlots?.clean;
  let buf: Buffer | null = null;
  if (url) { try { const rr = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" } }); if (rr.ok) buf = Buffer.from(await rr.arrayBuffer()); } catch {} }
  cells.push({ sku: r.sku ?? "?", buf, fixed: FIXED.has(r.sku) });
}

const COLS = 13, CELL = 150, LABEL = 20, PAD = 5;
const rowsN = Math.ceil(cells.length / COLS);
const W = COLS * CELL + (COLS + 1) * PAD, H = rowsN * (CELL + LABEL) + (rowsN + 1) * PAD;
const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
ctx.fillStyle = "#1a1a22"; ctx.fillRect(0, 0, W, H);
for (let i = 0; i < cells.length; i++) {
  const cx = PAD + (i % COLS) * (CELL + PAD), cy = PAD + Math.floor(i / COLS) * (CELL + LABEL + PAD);
  ctx.fillStyle = "#fff"; ctx.fillRect(cx, cy, CELL, CELL);
  const img = cells[i].buf ? await safeLoad(cells[i].buf!) : null;
  if (img) { const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, cy + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
  else { ctx.fillStyle = "#eee"; ctx.font = "12px Lbl"; ctx.fillText("няма", cx + 55, cy + CELL / 2); }
  // green tick = one of the 38 we just fixed
  ctx.fillStyle = cells[i].fixed ? "#39d353" : "#bbb"; ctx.font = "bold 12px Lbl";
  ctx.fillText(`${cells[i].fixed ? "✓ " : ""}${cells[i].sku}`, cx + 3, cy + CELL + 15);
}
const key = "catalog/_review/audit-190.png";
await sb.storage.from("media").upload(key, cv.toBuffer("image/png"), { contentType: "image/png", upsert: true });
console.log(`🔗 ${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
console.log(`fixed(green): ${cells.filter((c) => c.fixed).length}  ·  missing: ${cells.filter((c) => !c.buf).length}`);
