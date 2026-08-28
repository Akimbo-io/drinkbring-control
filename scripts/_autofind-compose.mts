/**
 * Source + compose the still-missing studio slides using the app's OWN image
 * scraper (findProductSourceImage: Bing/DDG direct fetch + a ~$0.001 gpt-4o-mini
 * gate). This does NOT use the WebSearch tool, so it is unaffected by the session
 * search-quota exhaustion, and uses no subagent tokens. Clean English queries
 * (gift-set words stripped) to avoid the box shots. Preview montage only.
 *
 *   npx tsx scripts/_autofind-compose.mts
 */
import fs from "node:fs";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
process.env.CATALOG_STUDIO_MAXW ??= "0.70";
process.env.CATALOG_STUDIO_TOP ??= "0.16";
process.env.CATALOG_STUDIO_BASE ??= "0.80";
process.env.CATALOG_STUDIO_BADGE_DODGE ??= "0";

import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
for (const f of ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"]) {
  if (fs.existsSync(f)) { GlobalFonts.registerFromPath(f, "Lbl"); break; }
}
const { findProductSourceImage } = await import("../src/lib/image-search");
const { composeCleanStudio } = await import("../src/lib/catalog-images");
const { sanitizePngForCanvas } = await import("../src/lib/png-sanitize");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;

// sku, clean English query (NO gift-set words), spirit type for the query noun.
const JOBS: Array<{ sku: string; q: string; cat: string; label: string }> = [
  { sku: "651", q: "Camus VSOP Elegance Cognac", cat: "cognac", label: "Camus VSOP" },
  { sku: "23423", q: "Glenfiddich 15 Solera Reserve", cat: "whisky", label: "Glenfiddich 15" },
  { sku: "24123", q: "Grey Goose Vodka", cat: "vodka", label: "Grey Goose" },
  { sku: "24041", q: "Debowa Oak Polish vodka", cat: "vodka", label: "Debowa Oak" },
  { sku: "24557", q: "John Barr Finest Blended Scotch Whisky", cat: "whisky", label: "John Barr" },
  { sku: "23980", q: "Kovachev anasonova anise", cat: "liqueur", label: "Kovachev Anason" },
  { sku: "23976", q: "Kovachev brandy", cat: "brandy", label: "Kovachev Brandy" },
  { sku: "23987", q: "Koskenkorva Lemon Lime Yarrow vodka", cat: "vodka", label: "Koskenkorva" },
  { sku: "23468", q: "Macallan Rare Cask", cat: "whisky", label: "Macallan Rare Cask" },
  { sku: "24559", q: "Gin Mare Mediterranean gin", cat: "gin", label: "Gin Mare" },
  { sku: "22354", q: "Mateus Rose wine", cat: "wine", label: "Mateus" },
  { sku: "24043", q: "Ostoya vodka", cat: "vodka", label: "Ostoya (glasses)" },
  { sku: "24042", q: "Ostoya vodka", cat: "vodka", label: "Ostoya" },
  { sku: "23797", q: "Patron Anejo tequila", cat: "tequila", label: "Patron Anejo" },
  { sku: "23502", q: "Presidente Marti 15 rum", cat: "rum", label: "Presidente Marti" },
  { sku: "23596", q: "Sambuca Molinari Extra", cat: "liqueur", label: "Sambuca Molinari" },
  { sku: "22766", q: "Signal Hill Canadian whisky", cat: "whisky", label: "Signal Hill" },
  { sku: "21858", q: "Singleton of Glendullan Classic", cat: "whisky", label: "Singleton" },
  { sku: "22868", q: "Russian Standard Original vodka", cat: "vodka", label: "Russian Standard" },
  { sku: "24289", q: "Stara Sokolova Dunja quince rakia", cat: "brandy", label: "Stara Sok. Dunja Lux" },
  { sku: "23513", q: "Stara Sokolova Dunja quince rakia", cat: "brandy", label: "Stara Sok. Dunja" },
  { sku: "23511", q: "Stara Sokolova Krusha pear rakia", cat: "brandy", label: "Stara Sok. Krusha" },
  { sku: "23799", q: "Woodford Reserve Batch Proof bourbon", cat: "whisky", label: "Woodford Batch Proof" },
];

const found: Record<string, string> = {};
const cells: Array<{ label: string; buf: Buffer | null; bad: boolean }> = [];
for (const j of JOBS) {
  let out: Buffer | null = null;
  let url: string | null = null;
  try {
    url = await findProductSourceImage(j.q, j.cat);
    if (url) {
      const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" } });
      if (r.ok) out = await composeCleanStudio(Buffer.from(await r.arrayBuffer()));
    }
  } catch { /* leave null */ }
  if (out && url) found[j.sku] = url;
  cells.push({ label: `${j.sku} ${j.label}`, buf: out, bad: !out });
  console.log(`${j.sku} ${out ? "ok  " + (url ?? "").slice(0, 60) : "— none"}`);
}
fs.writeFileSync(".out/autofind-sources.json", JSON.stringify(found, null, 2));

const COLS = 3, CELL = 400, LABEL = 40, PAD = 12;
const rows = Math.ceil(cells.length / COLS);
const W = COLS * CELL + (COLS + 1) * PAD, H = rows * (CELL + LABEL) + (rows + 1) * PAD;
const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
ctx.fillStyle = "#ececef"; ctx.fillRect(0, 0, W, H);
for (let i = 0; i < cells.length; i++) {
  const cx = PAD + (i % COLS) * (CELL + PAD);
  const cy = PAD + Math.floor(i / COLS) * (CELL + LABEL + PAD);
  ctx.fillStyle = "#fff"; ctx.fillRect(cx, cy, CELL, CELL);
  const c = cells[i];
  if (c.buf) {
    let img; try { img = await loadImage(c.buf); } catch { try { img = await loadImage(sanitizePngForCanvas(c.buf)); } catch { img = null; } }
    if (img) { const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, cy + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
  } else {
    ctx.fillStyle = "#fdeaea"; ctx.fillRect(cx, cy, CELL, CELL);
    ctx.fillStyle = "#b00020"; ctx.font = "18px Lbl"; ctx.fillText("no clean source — need link", cx + 30, cy + CELL / 2);
  }
  ctx.fillStyle = c.bad ? "#b00020" : "#111"; ctx.font = "bold 20px Lbl";
  ctx.fillText(c.label.slice(0, 32), cx + 4, cy + CELL + 27);
}
const key = "catalog/_review/sheet-scrape.png";
await sb.storage.from("media").upload(key, cv.toBuffer("image/png"), { contentType: "image/png", upsert: true });
console.log(`\n🔗 ${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
