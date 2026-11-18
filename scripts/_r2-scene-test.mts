/** Test the new house-style scene (composition E) on one product from each of 5
 *  categories, through the REAL pipeline (submitCatalogScene → poll, badged +
 *  uploaded to <sku>-scene.png). Saves badged results locally + a montage.
 *  Does NOT touch the batch. */
import fs from "node:fs";
import path from "node:path";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const OUT = path.join(process.cwd(), ".out", "scene-test");
fs.mkdirSync(OUT, { recursive: true });
const { submitCatalogScene, pollCatalogScene } = await import("../src/lib/catalog-images");
const { createCanvas, loadImage, GlobalFonts } = await import("@napi-rs/canvas");
if (fs.existsSync("C:/Windows/Fonts/arialbd.ttf")) GlobalFonts.registerFromPath("C:/Windows/Fonts/arialbd.ttf", "Lbl");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;

type P = { sku: string; name: string; category: string | null; clean: string | null };
const all = JSON.parse(fs.readFileSync(".out/scene-all/products.json", "utf8")) as P[];
const pick = (kw: string) => all.find((p) => p.clean && (p.category ?? "").toLowerCase().includes(kw));
const tests = [pick("уиски"), pick("водка"), pick("джин"), pick("ром"), pick("коняк")].filter(Boolean) as P[];
console.log("testing:", tests.map((t) => `${t.sku} ${t.name.slice(0, 20)}`).join(" | "));

async function run(p: P): Promise<string | null> {
  const sub = await submitCatalogScene({ name: p.name, sku: p.sku, category: p.category }, null, p.clean ?? undefined);
  if (!sub.ok) { console.log(`${p.sku} submit fail: ${sub.error}`); return null; }
  for (let i = 0; i < 70; i++) {
    const r = await pollCatalogScene({ name: p.name, sku: p.sku }, null, sub.taskId);
    if (!r.ok) { console.log(`${p.sku} poll fail: ${r.error}`); return null; }
    if (r.status === "ready") return r.url;
    await new Promise((res) => setTimeout(res, 5000));
  }
  console.log(`${p.sku} timeout`); return null;
}

const results = await Promise.all(tests.map(async (p) => {
  const url = await run(p);
  if (url) { try { fs.writeFileSync(path.join(OUT, `${p.sku}.png`), Buffer.from(await (await fetch(url)).arrayBuffer())); console.log(`${p.sku} ✅`); } catch {} }
  return { p, url };
}));

// montage
const CELL = 400, LABEL = 36, PAD = 12, COLS = 3;
const ok = results.filter((r) => r.url);
const rowsN = Math.ceil(ok.length / COLS);
const W = COLS * (CELL + PAD) + PAD, H = rowsN * (CELL + LABEL + PAD) + PAD;
const cv = createCanvas(W, H); const ctx = cv.getContext("2d");
ctx.fillStyle = "#e9e9ee"; ctx.fillRect(0, 0, W, H);
for (let i = 0; i < ok.length; i++) {
  const { p } = ok[i];
  const cx = PAD + (i % COLS) * (CELL + PAD); const cy = PAD + Math.floor(i / COLS) * (CELL + LABEL + PAD);
  ctx.fillStyle = "#fff"; ctx.fillRect(cx, cy, CELL, CELL);
  const fp = path.join(OUT, `${p.sku}.png`);
  if (fs.existsSync(fp)) { const img = await loadImage(fs.readFileSync(fp)); const s = Math.min(CELL / img.width, CELL / img.height); ctx.drawImage(img, cx + (CELL - img.width * s) / 2, cy + (CELL - img.height * s) / 2, img.width * s, img.height * s); }
  ctx.fillStyle = "#111"; ctx.font = "bold 16px Lbl"; ctx.fillText(`${p.sku} ${p.name}`.slice(0, 34), cx + 4, cy + CELL + 24);
}
fs.writeFileSync(path.join(OUT, "sheet.png"), cv.toBuffer("image/png"));
const key = "catalog/_review/r2-scene-test.png";
await sb.storage.from("media").upload(key, fs.readFileSync(path.join(OUT, "sheet.png")), { contentType: "image/png", upsert: true });
console.log(`\n${ok.length}/${tests.length} ok · ${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
