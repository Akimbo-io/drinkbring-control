/**
 * Reference check: the current site slide (box) + my fixed pick, next to real
 * Google Images listings of Chivas Regal 12, so we can see which bottle design
 * is today's actual bottle. Read-only.
 *   npx tsx scripts/_chivas-ref.mts
 */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
for (const f of ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"]) { if (fs.existsSync(f)) { GlobalFonts.registerFromPath(f, "Lbl"); break; } }
const { findProductSourceImage } = await import("../src/lib/image-search");
const { sanitizePngForCanvas } = await import("../src/lib/png-sanitize");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const KEY = process.env.SERPAPI_API_KEY!;
const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";

async function fetchBuf(u?: string) { if (!u) return null; try { const r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0" } }); return r.ok ? Buffer.from(await r.arrayBuffer()) : null; } catch { return null; } }
async function safeLoad(buf: Buffer) { try { return await loadImage(buf); } catch { try { return await loadImage(sanitizePngForCanvas(buf)); } catch { return null; } } }

// A = current site slide (box)
const { data: batch } = await sb.from("catalog_review_batches").select("state").eq("id", BATCH_ID).single();
// deno-lint-ignore no-explicit-any
const rows: any[] = (batch as any).state.rows ?? [];
const curUrl = rows.find((r) => r.sku === "1174")?.imageSlots?.clean;
const curBuf = await fetchBuf(curUrl);

// B = my fixed pick source (raw bottle photo)
let fixUrl = ""; try { fixUrl = (await findProductSourceImage("Chivas Regal 12 year blended scotch whisky", "whisky")) ?? ""; } catch {}
const fixBuf = await fetchBuf(fixUrl);

// C.. = real listings
const serp = `https://serpapi.com/search.json?engine=google_images&hl=en&q=${encodeURIComponent("Chivas Regal 12 Year Old blended scotch whisky 700ml bottle")}&api_key=${KEY}`;
let refs: any[] = [];
try { refs = ((await (await fetch(serp)).json()) as any).images_results ?? []; } catch {}

type Cell = { tag: string; sub: string; buf: Buffer | null; hot?: boolean };
const cells: Cell[] = [
  { tag: "A · СЕГА в сайта", sub: "(с кутия)", buf: curBuf, hot: true },
  { tag: "B · моят fix", sub: fixUrl.split("/")[2] ?? "", buf: fixBuf, hot: true },
];
for (let i = 0; i < 10 && i < refs.length; i++) {
  cells.push({ tag: `листинг #${i}`, sub: (refs[i].source ?? "").slice(0, 26), buf: await fetchBuf(refs[i].thumbnail) });
}

const COLS = 4, CELL = 260, LAB = 40, PAD = 10;
const rowsN = Math.ceil(cells.length / COLS);
const W = COLS * CELL + (COLS + 1) * PAD, H = rowsN * (CELL + LAB) + (rowsN + 1) * PAD;
const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
ctx.fillStyle = "#1c1c24"; ctx.fillRect(0, 0, W, H);
for (let i = 0; i < cells.length; i++) {
  const cx = PAD + (i % COLS) * (CELL + PAD), cy = PAD + Math.floor(i / COLS) * (CELL + LAB + PAD);
  ctx.fillStyle = cells[i].hot ? "#fff7e6" : "#fff"; ctx.fillRect(cx, cy, CELL, CELL);
  const img = cells[i].buf ? await safeLoad(cells[i].buf!) : null;
  if (img) { const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, cy + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
  else { ctx.fillStyle = "#bbb"; ctx.font = "13px Lbl"; ctx.fillText("—", cx + CELL / 2, cy + CELL / 2); }
  ctx.fillStyle = cells[i].hot ? "#c47b00" : "#ffd23f"; ctx.font = "bold 16px Lbl"; ctx.fillText(cells[i].tag, cx + 4, cy + CELL + 18);
  ctx.fillStyle = "#aaa"; ctx.font = "12px Lbl"; ctx.fillText(cells[i].sub, cx + 4, cy + CELL + 34);
}
fs.writeFileSync(`${process.env.CLAUDE_JOB_DIR}/tmp/chivas-ref.png`, cv.toBuffer("image/png"));
console.log(`fix source: ${fixUrl}`);
console.log(`current slide: ${curUrl}`);
console.log(`refs: ${refs.length}`);
console.log("saved local");
