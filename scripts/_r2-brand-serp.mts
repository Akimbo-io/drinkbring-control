/**
 * Round-2 brand logos: SerpAPI google_images contact sheet for the 13 flagged
 * brand slides, so I can pick the CORRECT real logo per brand (the auto-gate let
 * wrong entities through — Grupo Mateus for Mateus, a liquor store for Gin Mare,
 * Martí sports for Presidente, and the Absolut/Nikka slug-cache carried the wrong
 * variant). Numbered thumbnails + titles; saves the index→original map.
 *
 *   npx tsx scripts/_r2-brand-serp.mts
 *   → .out/brand-serp/sheet-<n>.png  + .out/brand-serp/map.json
 */
import fs from "node:fs";
import path from "node:path";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
for (const f of ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"]) {
  if (fs.existsSync(f)) { GlobalFonts.registerFromPath(f, "Lbl"); break; }
}
const { sanitizePngForCanvas } = await import("../src/lib/png-sanitize");
const KEY = process.env.SERPAPI_API_KEY!;
const OUT = path.join(process.cwd(), ".out", "brand-serp");
fs.mkdirSync(OUT, { recursive: true });

const JOBS: Array<{ sku: string; q: string; label: string }> = [
  { sku: "22354", q: "Mateus rose wine brand logo transparent", label: "Mateus (wine)" },
  { sku: "24559", q: "Gin Mare Mediterranean gin logo transparent", label: "Gin Mare" },
  { sku: "23502", q: "Presidente Marti anejo rum bottle logo", label: "Presidente Marti" },
  { sku: "24107", q: "Debowa Polska vodka logo transparent", label: "Debowa" },
  { sku: "24042", q: "Ostoya vodka logo transparent", label: "Ostoya" },
  { sku: "24551", q: "Olmeca tequila logo transparent png", label: "Olmeca" },
  { sku: "23438", q: "Michter's whiskey logo transparent png", label: "Michter's" },
  { sku: "24028", q: "Nikka whisky brand logo transparent png", label: "Nikka" },
  { sku: "23703", q: "Absolut Citron logo wordmark png", label: "Absolut Citron" },
  { sku: "24543", q: "Absolut Mango logo wordmark png", label: "Absolut Mango" },
  { sku: "23999", q: "Janneau Grand Armagnac logo transparent png", label: "Janneau" },
  { sku: "23849", q: "Nomad Outland whisky logo transparent png", label: "Nomad Outland" },
  { sku: "23448", q: "Arran single malt whisky distillery logo png", label: "Arran" },
];

const PER = 8;
const map: Record<string, Array<{ idx: number; title: string; original: string }>> = {};
type Thumb = { sku: string; idx: number; title: string; buf: Buffer | null };
const thumbs: Thumb[] = [];

for (const j of JOBS) {
  const url = `https://serpapi.com/search.json?engine=google_images&hl=en&q=${encodeURIComponent(j.q)}&api_key=${KEY}`;
  let results: any[] = [];
  try {
    const r = await fetch(url);
    const data = await r.json() as any;
    results = data.images_results ?? [];
  } catch { /* none */ }
  map[j.sku] = [];
  const top = results.slice(0, PER);
  for (let i = 0; i < PER; i++) {
    const it = top[i];
    if (!it) { thumbs.push({ sku: j.sku, idx: i, title: "", buf: null }); continue; }
    map[j.sku].push({ idx: i, title: (it.title ?? "").slice(0, 60), original: it.original });
    let buf: Buffer | null = null;
    try { const rr = await fetch(it.thumbnail, { headers: { "user-agent": "Mozilla/5.0" } }); if (rr.ok) buf = Buffer.from(await rr.arrayBuffer()); } catch {}
    thumbs.push({ sku: j.sku, idx: i, title: (it.title ?? "").slice(0, 26), buf });
  }
  console.log(`${j.sku} ${map[j.sku].length} results`);
}
fs.writeFileSync(path.join(OUT, "map.json"), JSON.stringify(map, null, 2));

async function safeLoad(buf: Buffer) { try { return await loadImage(buf); } catch { try { return await loadImage(sanitizePngForCanvas(buf)); } catch { return null; } } }
const CELL = 180, TITLE = 30, LABELW = 160, PAD = 8, ROWH = CELL + TITLE + PAD;
const ROWS_PER_PAGE = 7;
for (let page = 0; page * ROWS_PER_PAGE < JOBS.length; page++) {
  const rows = JOBS.slice(page * ROWS_PER_PAGE, (page + 1) * ROWS_PER_PAGE);
  const W = LABELW + PER * (CELL + PAD) + PAD, H = rows.length * ROWH + PAD;
  const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
  ctx.fillStyle = "#20202a"; ctx.fillRect(0, 0, W, H);
  for (let row = 0; row < rows.length; row++) {
    const j = rows[row];
    const cy = PAD + row * ROWH;
    ctx.fillStyle = "#fff"; ctx.font = "bold 16px Lbl";
    ctx.fillText(j.sku, 8, cy + 20);
    ctx.fillStyle = "#ffd23f"; ctx.font = "13px Lbl"; ctx.fillText(j.label.slice(0, 20), 8, cy + 42);
    for (let i = 0; i < PER; i++) {
      const t = thumbs.find((x) => x.sku === j.sku && x.idx === i);
      const cx = LABELW + i * (CELL + PAD);
      ctx.fillStyle = "#fff"; ctx.fillRect(cx, cy, CELL, CELL);
      const img = t?.buf ? await safeLoad(t.buf) : null;
      if (img) { const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, cy + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
      ctx.fillStyle = "#ffd23f"; ctx.font = "bold 15px Lbl"; ctx.fillText(`#${i}`, cx + 4, cy + CELL + 16);
      ctx.fillStyle = "#ccc"; ctx.font = "11px Lbl"; ctx.fillText((t?.title ?? "").slice(0, 26), cx + 28, cy + CELL + 16);
    }
  }
  const file = path.join(OUT, `sheet-${page + 1}.png`);
  fs.writeFileSync(file, cv.toBuffer("image/png"));
  console.log(`📄 ${file}`);
}
