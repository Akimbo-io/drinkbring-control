/**
 * Source clean SINGLE-BOTTLE photos for the 21 studio slides still blocked by a
 * box / extra glasses / wrong-or-missing source, using the app's own scraper
 * (findProductSourceImage — no WebSearch quota) with the now-stricter gate that
 * rejects gift boxes, sets and extra glasses. Compose each through the fixed
 * no-key composer, save the winning source URLs, montage for review.
 *
 *   npx tsx scripts/_source-clean.mts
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
const { composeStudioNoKey } = await import("../src/lib/studio-nokey");
const { sanitizePngForCanvas } = await import("../src/lib/png-sanitize");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;

// sku, clean English single-bottle query, spirit category for the gate.
const JOBS: Array<{ sku: string; q: string; cat: string; label: string }> = [
  { sku: "21858", q: "The Singleton of Glendullan Classic single malt whisky", cat: "whisky", label: "Singleton Glendullan" },
  { sku: "22354", q: "Mateus Branco white wine", cat: "wine", label: "Mateus Branco" },
  { sku: "22923", q: "Flor de Cana Centenario 20 year rum", cat: "rum", label: "Flor de Cana 20" },
  { sku: "23423", q: "Glenfiddich 15 year Solera Reserve single malt whisky", cat: "whisky", label: "Glenfiddich 15 Solera" },
  { sku: "23428", q: "Dalmore 15 year single malt whisky", cat: "whisky", label: "Dalmore 15" },
  { sku: "23431", q: "Gordon's Premium Pink distilled gin", cat: "gin", label: "Gordon's Pink" },
  { sku: "23502", q: "Presidente Marti 15 anos Dominican brandy", cat: "brandy", label: "Presidente Marti 15" },
  { sku: "23511", q: "Stara Sokolova Kruska pear brandy rakia", cat: "brandy", label: "Stara Sokolova Krusha" },
  { sku: "23513", q: "Stara Sokolova Dunja quince brandy rakia", cat: "brandy", label: "Stara Sokolova Dunja" },
  { sku: "23976", q: "Kovachev brandy", cat: "brandy", label: "Kovachev Brandy" },
  { sku: "23980", q: "Kovachev anason anise rakia", cat: "liqueur", label: "Kovachev Anason" },
  { sku: "23999", q: "Janneau VS Grand Armagnac", cat: "brandy", label: "Janneau VS Armagnac" },
  { sku: "24098", q: "Dictador Colombian White age rum", cat: "rum", label: "Dictador White" },
  { sku: "24333", q: "Johnnie Walker Gold Label Reserve blended scotch whisky", cat: "whisky", label: "JW Gold Label Reserve" },
  { sku: "24546", q: "Gordon's Tropical Passionfruit flavoured gin", cat: "gin", label: "Gordon's Tropical" },
  { sku: "24557", q: "John Barr Finest blended scotch whisky", cat: "whisky", label: "John Barr" },
  { sku: "651", q: "Camus VSOP Elegance cognac", cat: "cognac", label: "Camus VSOP" },
  { sku: "24043", q: "Ostoya Polish vodka", cat: "vodka", label: "Ostoya (no glasses)" },
  { sku: "24289", q: "Stara Sokolova Dunja quince brandy rakia", cat: "brandy", label: "Stara Sokolova Dunja Lux" },
  { sku: "23351", q: "Johnnie Walker Blue Label King George V blended scotch whisky", cat: "whisky", label: "JW Blue King George V" },
  { sku: "544", q: "Johnnie Walker Gold Label blended scotch whisky", cat: "whisky", label: "JW Gold 1L" },
];

const found: Record<string, string> = {};
const cells: Array<{ label: string; buf: Buffer | null; ok: boolean }> = [];
for (const j of JOBS) {
  let out: Buffer | null = null;
  let url: string | null = null;
  try {
    url = await findProductSourceImage(j.q, j.cat);
    if (url) {
      const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" } });
      if (r.ok) out = await composeStudioNoKey(Buffer.from(await r.arrayBuffer()));
    }
  } catch { /* leave null */ }
  if (out && url) found[j.sku] = url;
  cells.push({ label: `${j.sku} ${j.label}`, buf: out, ok: !!out });
  console.log(`${j.sku} ${out ? "ok  " + (url ?? "").slice(0, 70) : "— NONE"}`);
}
fs.writeFileSync(".out/clean-sources.json", JSON.stringify(found, null, 2));

async function safeLoad(buf: Buffer) {
  try { return await loadImage(buf); } catch { try { return await loadImage(sanitizePngForCanvas(buf)); } catch { return null; } }
}
const COLS = 4, CELL = 340, LABEL = 34, PAD = 12;
const rows = Math.ceil(cells.length / COLS);
const W = COLS * CELL + (COLS + 1) * PAD, H = rows * (CELL + LABEL) + (rows + 1) * PAD;
const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
ctx.fillStyle = "#ececef"; ctx.fillRect(0, 0, W, H);
for (let i = 0; i < cells.length; i++) {
  const cx = PAD + (i % COLS) * (CELL + PAD), cy = PAD + Math.floor(i / COLS) * (CELL + LABEL + PAD);
  ctx.fillStyle = cells[i].ok ? "#fff" : "#fdeaea"; ctx.fillRect(cx, cy, CELL, CELL);
  const img = cells[i].buf ? await safeLoad(cells[i].buf!) : null;
  if (img) { const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, cy + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
  else { ctx.fillStyle = "#b00020"; ctx.font = "bold 20px Lbl"; ctx.fillText("ТРЯБВА ЛИНК", cx + CELL / 2 - 68, cy + CELL / 2); }
  ctx.fillStyle = cells[i].ok ? "#111" : "#b00020"; ctx.font = "bold 18px Lbl";
  ctx.fillText(cells[i].label.slice(0, 36), cx + 4, cy + CELL + 24);
}
const key = "catalog/_review/clean-sourced.png";
await sb.storage.from("media").upload(key, cv.toBuffer("image/png"), { contentType: "image/png", upsert: true });
const okc = cells.filter((c) => c.ok).length;
console.log(`\n🔗 ${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
console.log(`сглобени: ${okc}/${cells.length}`);
