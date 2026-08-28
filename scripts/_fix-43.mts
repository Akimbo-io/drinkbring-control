/**
 * Re-source + compose the still-bad slides (strict single-bottle gate, look past
 * boxes). Grid montage of the FIXED results (compare against still-bad-43 for
 * before). Saves .out/fix43-sources.json. No batch write.
 *   npx tsx scripts/_fix-43.mts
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
process.env.CATALOG_SOURCE_GATE_BUDGET = "16";

import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
for (const f of ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"]) { if (fs.existsSync(f)) { GlobalFonts.registerFromPath(f, "Lbl"); break; } }
const { findProductSourceImage } = await import("../src/lib/image-search");
const { composeStudioNoKey } = await import("../src/lib/studio-nokey");
const { sanitizePngForCanvas } = await import("../src/lib/png-sanitize");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;

const JOBS: Array<{ sku: string; q: string; cat: string; label: string }> = [
  { sku: "21964", q: "Burgas 63 Pearl Bulgarian brandy", cat: "brandy", label: "Burgas 63" },
  { sku: "24545", q: "Bloom Jasmine and Rose premium gin", cat: "gin", label: "Bloom Jasmine Rose" },
  { sku: "23792", q: "Glenfiddich 15 year Solera single malt whisky", cat: "whisky", label: "Glenfiddich 15 Vat3" },
  { sku: "24067", q: "Glenfiddich Perpetual Collection Vat 01 single malt whisky", cat: "whisky", label: "Glenfiddich Vat1" },
  { sku: "23492", q: "Glen Talloch blended scotch whisky", cat: "whisky", label: "Glen Talloch" },
  { sku: "23253", q: "Grant's Triple Wood blended scotch whisky", cat: "whisky", label: "Grants Triple Wood" },
  { sku: "24107", q: "Debowa fire extinguisher shaped vodka", cat: "vodka", label: "Debowa Fire Ext" },
  { sku: "23831", q: "Debowa Military grenade shaped vodka", cat: "vodka", label: "Debowa Military" },
  { sku: "24106", q: "Johnnie Walker Black Label blended scotch whisky", cat: "whisky", label: "JW Black Icon" },
  { sku: "23684", q: "Johnnie Walker Black Label blended scotch whisky", cat: "whisky", label: "JW Black Icon 1L" },
  { sku: "24562", q: "Evan Williams Bottled in Bond bourbon", cat: "whisky", label: "Evan Williams BiB" },
  { sku: "24547", q: "Engine pure organic gin can", cat: "gin", label: "Engine Gin" },
  { sku: "23716", q: "Camus VSOP Intensely Aromatic cognac", cat: "cognac", label: "Camus VSOP Intensely" },
  { sku: "23759", q: "Karat vodka", cat: "vodka", label: "Karat Vodka" },
  { sku: "23764", q: "Crystal Head vodka skull bottle", cat: "vodka", label: "Crystal Head" },
  { sku: "22769", q: "Crystal Head vodka skull bottle", cat: "vodka", label: "Crystal Head +2" },
  { sku: "24287", q: "Laplandia super premium vodka", cat: "vodka", label: "Laplandia" },
  { sku: "24053", q: "Loch Lomond 12 year single malt whisky", cat: "whisky", label: "Loch Lomond 12" },
  { sku: "22667", q: "Macallan Harmony Collection Rich Cacao single malt whisky", cat: "whisky", label: "Macallan Rich Cacao" },
  { sku: "23450", q: "Moet Chandon Imperial Brut champagne", cat: "wine", label: "Moet Imperial" },
  { sku: "24075", q: "Old St Andrews 10 year whisky golf ball bottle", cat: "whisky", label: "Old St Andrews" },
  { sku: "23524", q: "Nikka Taketsuru pure malt whisky", cat: "whisky", label: "Nikka Taketsuru" },
  { sku: "24551", q: "Olmeca Blanco tequila", cat: "tequila", label: "Olmeca Blanco" },
  { sku: "23849", q: "Nomad Outland whisky", cat: "whisky", label: "Nomad Outland" },
  { sku: "23501", q: "Praia Gold rum", cat: "rum", label: "Praia Gold" },
  { sku: "23538", q: "Remy Martin VSOP cognac", cat: "cognac", label: "Remy Martin VSOP" },
  { sku: "23717", q: "Remy Martin Club cognac", cat: "cognac", label: "Remy Martin Club" },
  { sku: "954", q: "Robert Burns blended scotch whisky Arran", cat: "whisky", label: "Robert Burns" },
  { sku: "23491", q: "Misen Ginjo sake", cat: "wine", label: "Sake Misen Ginjo" },
  { sku: "23510", q: "Stara Sokolova 7 year old brandy", cat: "brandy", label: "Stara Sokolova 7" },
  { sku: "23473", q: "Stolichnaya Premium Red Label vodka", cat: "vodka", label: "Stolichnaya Red" },
  { sku: "24055", q: "Tamnavulin Sherry Cask Edition single malt whisky", cat: "whisky", label: "Tamnavulin Sherry" },
  { sku: "22721", q: "ouzo of Chios Greek", cat: "liqueur", label: "Uzo Chios Rempico" },
  { sku: "24291", q: "Hatozaki Small Batch Japanese whisky", cat: "whisky", label: "Hatozaki Small Batch" },
  { sku: "24290", q: "Hatozaki Finest Blended Japanese whisky", cat: "whisky", label: "Hatozaki Finest" },
  { sku: "23432", q: "The High Commissioner blended scotch whisky", cat: "whisky", label: "High Commissioner" },
  { sku: "23747", q: "Chivas Regal 12 year blended scotch whisky", cat: "whisky", label: "Chivas 12 +cradle" },
  { sku: "24122", q: "Chivas Regal 12 year blended scotch whisky", cat: "whisky", label: "Chivas 12 1L" },
  { sku: "1174", q: "Chivas Regal 12 year old blended scotch whisky 700ml", cat: "whisky", label: "Chivas 12 0.7" },
  { sku: "24080", q: "Chivas Regal 21 year old blended scotch whisky", cat: "whisky", label: "Chivas 21" },
  { sku: "23685", q: "Chivas Regal 18 year old blended scotch whisky", cat: "whisky", label: "Chivas 18" },
  { sku: "24057", q: "Chivas Regal 13 year old Extra Irish Cask whisky", cat: "whisky", label: "Chivas 13 Irish" },
];

const found: Record<string, string> = fs.existsSync(".out/fix43-sources.json") ? JSON.parse(fs.readFileSync(".out/fix43-sources.json", "utf8")) : {};
const cells: Array<{ label: string; buf: Buffer | null; ok: boolean }> = [];
for (const j of JOBS) {
  let out: Buffer | null = null; let url: string | null = null;
  try { url = await findProductSourceImage(j.q, j.cat); if (url) { const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" } }); if (r.ok) out = await composeStudioNoKey(Buffer.from(await r.arrayBuffer())); } } catch {}
  if (out && url) found[j.sku] = url; else delete found[j.sku];
  cells.push({ label: `${j.sku} ${j.label}`, buf: out, ok: !!out });
  console.log(`${j.sku} ${out ? "ok  " + (url ?? "").slice(0, 66) : "— NONE"}`);
}
fs.writeFileSync(".out/fix43-sources.json", JSON.stringify(found, null, 2));

async function safeLoad(buf: Buffer) { try { return await loadImage(buf); } catch { try { return await loadImage(sanitizePngForCanvas(buf)); } catch { return null; } } }
const COLS = 6, CELL = 250, LABEL = 32, PAD = 8;
const rowsN = Math.ceil(cells.length / COLS);
const W = COLS * CELL + (COLS + 1) * PAD, H = rowsN * (CELL + LABEL) + (rowsN + 1) * PAD;
const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
ctx.fillStyle = "#ececef"; ctx.fillRect(0, 0, W, H);
for (let i = 0; i < cells.length; i++) {
  const cx = PAD + (i % COLS) * (CELL + PAD), cy = PAD + Math.floor(i / COLS) * (CELL + LABEL + PAD);
  ctx.fillStyle = cells[i].ok ? "#fff" : "#fdeaea"; ctx.fillRect(cx, cy, CELL, CELL);
  const img = cells[i].buf ? await safeLoad(cells[i].buf!) : null;
  if (img) { const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, cy + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
  else { ctx.fillStyle = "#b00020"; ctx.font = "bold 16px Lbl"; ctx.fillText("ТРЯБВА ЛИНК", cx + CELL / 2 - 60, cy + CELL / 2); }
  ctx.fillStyle = cells[i].ok ? "#111" : "#b00020"; ctx.font = "bold 15px Lbl";
  ctx.fillText(cells[i].label.slice(0, 30), cx + 4, cy + CELL + 20);
}
const key = "catalog/_review/fixed-43.png";
await sb.storage.from("media").upload(key, cv.toBuffer("image/png"), { contentType: "image/png", upsert: true });
console.log(`\n🔗 ${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
console.log(`сглобени: ${cells.filter((c) => c.ok).length}/${cells.length}`);
