/**
 * Contact sheet of real Google Images results (via SerpAPI) for the stubborn
 * studio slides, so a human can pick the right SINGLE BARE BOTTLE of the right
 * BRAND — something the vision gate can't do (it can't tell Stara Sokolova from
 * another pear brandy). Numbered thumbnails + titles; saves the index→original
 * map for the compose step.
 *
 *   npx tsx scripts/_serp-sheet.mts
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
const KEY = process.env.SERPAPI_API_KEY!;

const JOBS: Array<{ sku: string; q: string; label: string }> = [
  { sku: "21858", q: "Singleton of Glendullan Classic single malt whisky bottle", label: "Singleton Glendullan" },
  { sku: "22923", q: "Flor de Cana Centenario 20 year rum bottle", label: "Flor de Cana 20" },
  { sku: "23502", q: "Presidente Marti 15 anos brandy bottle", label: "Presidente Marti 15" },
  { sku: "23511", q: "Stara Sokolova kruska pear rakija bottle", label: "Stara Sokolova Krusha" },
  { sku: "23976", q: "Kovachev brandy bottle rakia", label: "Kovachev Brandy" },
  { sku: "23980", q: "Kovachev anason anise bottle", label: "Kovachev Anason" },
  { sku: "24333", q: "Johnnie Walker Gold Label Reserve whisky bottle", label: "JW Gold Label Reserve" },
  { sku: "23431", q: "Gordon's Pink gin 70cl bottle", label: "Gordon's Pink" },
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
    thumbs.push({ sku: j.sku, idx: i, title: (it.title ?? "").slice(0, 28), buf });
  }
  console.log(`${j.sku} ${map[j.sku].length} results`);
}
fs.writeFileSync(".out/serp-map.json", JSON.stringify(map, null, 2));

async function safeLoad(buf: Buffer) { try { return await loadImage(buf); } catch { try { return await loadImage(sanitizePngForCanvas(buf)); } catch { return null; } } }
const CELL = 170, TITLE = 30, LABELW = 150, PAD = 8, ROWH = CELL + TITLE + PAD;
const W = LABELW + PER * (CELL + PAD) + PAD, H = JOBS.length * ROWH + PAD;
const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
ctx.fillStyle = "#20202a"; ctx.fillRect(0, 0, W, H);
for (let row = 0; row < JOBS.length; row++) {
  const cy = PAD + row * ROWH;
  ctx.fillStyle = "#fff"; ctx.font = "bold 16px Lbl";
  ctx.fillText(JOBS[row].sku, 8, cy + 20);
  ctx.fillStyle = "#bbb"; ctx.font = "13px Lbl"; ctx.fillText(JOBS[row].label.slice(0, 18), 8, cy + 40);
  for (let i = 0; i < PER; i++) {
    const t = thumbs.find((x) => x.sku === JOBS[row].sku && x.idx === i);
    const cx = LABELW + i * (CELL + PAD);
    ctx.fillStyle = "#fff"; ctx.fillRect(cx, cy, CELL, CELL);
    const img = t?.buf ? await safeLoad(t.buf) : null;
    if (img) { const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, cy + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
    ctx.fillStyle = "#ffd23f"; ctx.font = "bold 15px Lbl"; ctx.fillText(`#${i}`, cx + 4, cy + CELL + 16);
    ctx.fillStyle = "#ccc"; ctx.font = "11px Lbl"; ctx.fillText((t?.title ?? "").slice(0, 24), cx + 26, cy + CELL + 16);
  }
}
const key = "catalog/_review/serp-sheet.png";
await sb.storage.from("media").upload(key, cv.toBuffer("image/png"), { contentType: "image/png", upsert: true });
console.log(`\n🔗 ${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
