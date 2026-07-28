import fs from "node:fs";
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
if (fs.existsSync("C:/Windows/Fonts/arialbd.ttf")) GlobalFonts.registerFromPath("C:/Windows/Fonts/arialbd.ttf", "Lbl");
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) { const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue; const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim(); }
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
// download real bottle
const real = Buffer.from(await (await fetch(`${sb.storage.from("media").getPublicUrl("catalog/4-clean.png").data.publicUrl}?v=${Date.now()}`)).arrayBuffer());
fs.writeFileSync(".out/scene-r2/4-real.png", real);
const CELL = 400, LABEL = 40, PAD = 12;
const items: Array<[string, string]> = [[".out/scene-r2/4-old.png", "OLD scene (red roses, 94pf = WRONG)"], [".out/scene-r2/4-new.png", "NEW scene (gold roses, 90pf)"], [".out/scene-r2/4-real.png", "REAL bottle (studio)"]];
const W = 3 * (CELL + PAD) + PAD, H = CELL + LABEL + 2 * PAD;
const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
ctx.fillStyle = "#e9e9ee"; ctx.fillRect(0, 0, W, H);
for (let c = 0; c < 3; c++) {
  const cx = PAD + c * (CELL + PAD);
  ctx.fillStyle = "#fff"; ctx.fillRect(cx, PAD, CELL, CELL);
  const [p, tag] = items[c];
  if (fs.existsSync(p)) { const img = await loadImage(fs.readFileSync(p)); const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, PAD + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
  ctx.fillStyle = c === 2 ? "#0a0" : c === 1 ? "#0a0" : "#b00"; ctx.font = "bold 15px Lbl"; ctx.fillText(tag, cx + 6, PAD + CELL + 24);
}
fs.writeFileSync(".out/scene-3way.png", cv.toBuffer("image/png"));
const key = "catalog/_review/r2-scene-3way.png";
await sb.storage.from("media").upload(key, fs.readFileSync(".out/scene-3way.png"), { contentType: "image/png", upsert: true });
console.log(`${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
