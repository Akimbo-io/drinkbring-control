/** Before/after review sheet for the 13 corrected brand slides: OLD (current
 *  batch pointer) | NEW (.out/brand-r2/<sku>.png). Local PNG pages I can view. */
import fs from "node:fs";
import path from "node:path";
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
for (const f of ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"]) {
  if (fs.existsSync(f)) { GlobalFonts.registerFromPath(f, "Lbl"); break; }
}
const { sanitizePngForCanvas } = await import("../src/lib/png-sanitize");
const OUT = path.join(process.cwd(), ".out", "brand-r2");
const inv = JSON.parse(fs.readFileSync(".out/flag-inventory.json", "utf8")) as Array<{ sku: string; name: string; slots: string[]; imageSlots: Record<string, string> }>;
const brands = inv.filter((r) => r.slots.includes("brand"));

async function load(bufOrUrl: Buffer | string) {
  try {
    const buf = typeof bufOrUrl === "string" ? Buffer.from(await (await fetch(bufOrUrl)).arrayBuffer()) : bufOrUrl;
    try { return await loadImage(buf); } catch { return await loadImage(sanitizePngForCanvas(buf)); }
  } catch { return null; }
}

const CELL = 300, LABEL = 40, PAD = 12, COLS = 2;
const ROWS_PER_PAGE = 5;
for (let page = 0; page * ROWS_PER_PAGE < brands.length; page++) {
  const rows = brands.slice(page * ROWS_PER_PAGE, (page + 1) * ROWS_PER_PAGE);
  const W = COLS * (CELL + PAD) + PAD + 30;
  const H = rows.length * (CELL + LABEL + PAD) + PAD;
  const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
  ctx.fillStyle = "#e9e9ee"; ctx.fillRect(0, 0, W, H);
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const cy = PAD + r * (CELL + LABEL + PAD);
    const oldImg = await load(row.imageSlots.brand);
    const newBuf = fs.existsSync(path.join(OUT, `${row.sku}.png`)) ? fs.readFileSync(path.join(OUT, `${row.sku}.png`)) : null;
    const newImg = newBuf ? await load(newBuf) : null;
    const pair: Array<[string, typeof oldImg]> = [["OLD", oldImg], ["NEW", newImg]];
    for (let c = 0; c < 2; c++) {
      const cx = PAD + c * (CELL + PAD) + 30;
      ctx.fillStyle = "#fff"; ctx.fillRect(cx, cy, CELL, CELL);
      const [tag, img] = pair[c];
      if (img) { const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, cy + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
      else { ctx.fillStyle = "#c00"; ctx.font = "16px Lbl"; ctx.fillText("—", cx + 10, cy + 28); }
      ctx.fillStyle = c === 0 ? "#999" : "#0a0"; ctx.font = "bold 15px Lbl"; ctx.fillText(tag, cx + 6, cy + CELL - 8);
    }
    ctx.fillStyle = "#111"; ctx.font = "bold 18px Lbl";
    ctx.fillText(`${row.sku}  ${row.name}`.slice(0, 46), PAD + 30, cy + CELL + 26);
  }
  const file = path.join(OUT, `review-${page + 1}.png`);
  fs.writeFileSync(file, cv.toBuffer("image/png"));
  console.log(`📄 ${file}`);
}
