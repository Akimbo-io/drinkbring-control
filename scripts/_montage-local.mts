/**
 * Montage all PNGs in a folder into labeled 3-col contact sheets (by filename).
 *   npx tsx scripts/_montage-local.mts <dir> [outPrefix]
 */
import fs from "node:fs";
import path from "node:path";
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";

for (const f of ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"]) {
  if (fs.existsSync(f)) { GlobalFonts.registerFromPath(f, "Lbl"); break; }
}

const DIR = process.argv[2] ?? path.join(process.cwd(), ".out", "regen-studio");
const PREFIX = process.argv[3] ?? "sheet";
const OUT = path.join(process.cwd(), ".out", "verify");
fs.mkdirSync(OUT, { recursive: true });

const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".png")).sort();
const COLS = 3, CELL = 380, LABEL = 30, PAD = 10, PER = 9;

for (let p = 0; p * PER < files.length; p++) {
  const page = files.slice(p * PER, (p + 1) * PER);
  const rowsN = Math.ceil(page.length / COLS);
  const W = COLS * (CELL + PAD) + PAD, H = rowsN * (CELL + LABEL + PAD) + PAD;
  const cv = createCanvas(W, H);
  const ctx = cv.getContext("2d");
  ctx.fillStyle = "#e9e9ee"; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < page.length; i++) {
    const cx = PAD + (i % COLS) * (CELL + PAD);
    const cy = PAD + Math.floor(i / COLS) * (CELL + LABEL + PAD);
    ctx.fillStyle = "#ffffff"; ctx.fillRect(cx, cy, CELL, CELL);
    const img = await loadImage(fs.readFileSync(path.join(DIR, page[i])));
    const s = Math.min(CELL / img.width, CELL / img.height);
    const w = img.width * s, h = img.height * s;
    ctx.drawImage(img, cx + (CELL - w) / 2, cy + (CELL - h) / 2, w, h);
    ctx.fillStyle = "#111"; ctx.font = "bold 20px Lbl";
    ctx.fillText(page[i].replace(".png", ""), cx + 4, cy + CELL + 22);
  }
  const file = path.join(OUT, `${PREFIX}-${p + 1}.png`);
  fs.writeFileSync(file, cv.toBuffer("image/png"));
  console.log(`📄 ${file} (${page.length})`);
}
