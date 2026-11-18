import fs from "node:fs";
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
if (fs.existsSync("C:/Windows/Fonts/arialbd.ttf")) GlobalFonts.registerFromPath("C:/Windows/Fonts/arialbd.ttf", "Lbl");
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) { const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue; const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim(); }
const CELL = 460, LABEL = 34, PAD = 12;
const W = 2 * (CELL + PAD) + PAD, H = CELL + LABEL + 2 * PAD;
const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
ctx.fillStyle = "#e9e9ee"; ctx.fillRect(0, 0, W, H);
const imgs: Array<[string, string]> = [[".out/scene-r2/4-old.png", "OLD (side-heavy)"], [".out/scene-r2/4-new.png", "NEW (centered, but label redrawn)"]];
for (let c = 0; c < 2; c++) {
  const cx = PAD + c * (CELL + PAD);
  ctx.fillStyle = "#fff"; ctx.fillRect(cx, PAD, CELL, CELL);
  const [p, tag] = imgs[c];
  if (fs.existsSync(p)) { const img = await loadImage(fs.readFileSync(p)); const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, PAD + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
  ctx.fillStyle = c === 0 ? "#999" : "#0a0"; ctx.font = "bold 16px Lbl"; ctx.fillText(tag, cx + 6, PAD + CELL + 24);
}
fs.writeFileSync(".out/scene-cmp.png", cv.toBuffer("image/png"));
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const key = "catalog/_review/r2-scene-cmp.png";
await sb.storage.from("media").upload(key, fs.readFileSync(".out/scene-cmp.png"), { contentType: "image/png", upsert: true });
console.log(`${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
