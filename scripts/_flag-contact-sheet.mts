/**
 * Build labeled contact-sheet montages of every FLAGGED product's flagged
 * slide(s), so the whole flagged set can be visually audited at a glance.
 * Read-only against the batch; downloads current slide files and grids them.
 *
 *   npx tsx scripts/_flag-contact-sheet.mts
 *   → .out/contact/<slot>-<page>.png
 */
import fs from "node:fs";
import path from "node:path";
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}

// A font for the labels (Windows Arial is always present here).
for (const f of ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"]) {
  if (fs.existsSync(f)) { GlobalFonts.registerFromPath(f, "Lbl"); break; }
}

const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const OUT = path.join(process.cwd(), ".out", "contact");
fs.mkdirSync(OUT, { recursive: true });

const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient();
if (!sb) { console.error("no service role key"); process.exit(1); }

const { data: batch, error } = await sb
  .from("catalog_review_batches").select("state").eq("id", BATCH_ID).single();
if (error || !batch) { console.error("load failed", error?.message); process.exit(1); }
// deno-lint-ignore no-explicit-any
const state = (batch as { state: any }).state;
const rows: Array<{ sku: string | null; name: string; imageSlots?: Record<string, string>; imageIssues?: Record<string, string> }> = state.rows;

type Cell = { sku: string; name: string; slot: string; note: string; url: string };
const cells: Record<string, Cell[]> = { clean: [], brand: [], scene: [] };
// VERIFY mode: pass a comma-list of SKUs to montage their CURRENT slots (post-fix)
// instead of the live imageIssues flags.
const VERIFY = process.env.VERIFY_SKUS?.split(",").map((s) => s.trim());
const VERIFY_SLOTS = (process.env.VERIFY_SLOTS ?? "brand,clean,scene").split(",");
for (const r of rows) {
  if (VERIFY) {
    if (!r.sku || !VERIFY.includes(r.sku)) continue;
    for (const slot of VERIFY_SLOTS) {
      const url = r.imageSlots?.[slot];
      if (url) (cells[slot] ??= []).push({ sku: r.sku, name: r.name, slot, note: "", url });
    }
    continue;
  }
  if (!r.imageIssues) continue;
  for (const [slot, note] of Object.entries(r.imageIssues)) {
    if (!note?.trim()) continue;
    const url = r.imageSlots?.[slot];
    if (!url) continue;
    (cells[slot] ??= []).push({ sku: r.sku ?? "—", name: r.name, slot, note, url });
  }
}

const COLS = 3, CELL = 380, LABEL = 46, PAD = 10;
async function sheet(list: Cell[], name: string) {
  if (!list.length) return;
  const perPage = COLS * 3; // 3x3
  for (let p = 0; p * perPage < list.length; p++) {
    const page = list.slice(p * perPage, (p + 1) * perPage);
    const rowsN = Math.ceil(page.length / COLS);
    const W = COLS * (CELL + PAD) + PAD;
    const H = rowsN * (CELL + LABEL + PAD) + PAD;
    const cv = createCanvas(W, H);
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#e9e9ee"; ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < page.length; i++) {
      const c = page[i];
      const cx = PAD + (i % COLS) * (CELL + PAD);
      const cy = PAD + Math.floor(i / COLS) * (CELL + LABEL + PAD);
      ctx.fillStyle = "#ffffff"; ctx.fillRect(cx, cy, CELL, CELL);
      try {
        const buf = Buffer.from(await (await fetch(c.url)).arrayBuffer());
        const img = await loadImage(buf);
        const s = Math.min(CELL / img.width, CELL / img.height);
        const w = img.width * s, h = img.height * s;
        ctx.drawImage(img, cx + (CELL - w) / 2, cy + (CELL - h) / 2, w, h);
      } catch {
        ctx.fillStyle = "#c00"; ctx.font = '16px Lbl';
        ctx.fillText("load failed", cx + 10, cy + 30);
      }
      ctx.fillStyle = "#111"; ctx.font = "bold 20px Lbl";
      ctx.fillText(`${c.sku}  ${c.name}`.slice(0, 42), cx + 4, cy + CELL + 22);
      if (c.note && c.note !== ".") {
        ctx.fillStyle = "#b00"; ctx.font = "16px Lbl";
        ctx.fillText(`⚑ ${c.note}`.slice(0, 52), cx + 4, cy + CELL + 42);
      }
    }
    const file = path.join(OUT, `${name}-${p + 1}.png`);
    fs.writeFileSync(file, cv.toBuffer("image/png"));
    console.log(`📄 ${file}  (${page.length} products)`);
  }
}

await sheet(cells.clean, "clean");
await sheet(cells.brand, "brand");
await sheet(cells.scene, "scene");
console.log(`\nclean:${cells.clean.length} brand:${cells.brand.length} scene:${cells.scene.length}`);
