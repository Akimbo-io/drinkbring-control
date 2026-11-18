/**
 * Generate the house-style СЦЕНА for ALL products in the batch, through the real
 * pipeline (submitCatalogScene → poll → badged + uploaded to <sku>-scene.png).
 * Worker pool (concurrency), per-product retries, and INCREMENTAL saving so the
 * ~1-2h run is resumable — re-running skips SKUs already in urls.json.
 * Does NOT touch the batch JSON (that's _r2-scene-apply.mts).
 *
 *   npx tsx scripts/_r2-scene-all.mts            # all pending
 *   ONLY=24028,24287 npx tsx scripts/_r2-scene-all.mts   # just these
 */
import fs from "node:fs";
import path from "node:path";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const OUT = path.join(process.cwd(), ".out", "scene-all");
fs.mkdirSync(OUT, { recursive: true });
const URLS = path.join(OUT, "urls.json");
const FAILS = path.join(OUT, "fails.json");
const CONCURRENCY = 8;
const MAX_RETRY = 2;

const { submitCatalogScene, pollCatalogScene } = await import("../src/lib/catalog-images");

type P = { sku: string; name: string; category: string | null; clean: string | null };
const all = (JSON.parse(fs.readFileSync(path.join(OUT, "products.json"), "utf8")) as P[]).filter((p) => p.clean);
const urls: Record<string, string> = fs.existsSync(URLS) ? JSON.parse(fs.readFileSync(URLS, "utf8")) : {};
const only = process.env.ONLY?.split(",").map((s) => s.trim());
const todo = all.filter((p) => (only ? only.includes(p.sku) : !urls[p.sku]));
console.log(`total:${all.length}  already done:${Object.keys(urls).length}  to render:${todo.length}  concurrency:${CONCURRENCY}`);

const fails: string[] = [];
let started = 0, finished = 0;
const t0 = Date.now();
function saveUrls() { fs.writeFileSync(URLS, JSON.stringify(urls, null, 2)); }

async function runOne(p: P): Promise<string | null> {
  const sub = await submitCatalogScene({ name: p.name, sku: p.sku, category: p.category }, null, p.clean ?? undefined);
  if (!sub.ok) return null;
  for (let i = 0; i < 75; i++) {
    const r = await pollCatalogScene({ name: p.name, sku: p.sku }, null, sub.taskId);
    if (!r.ok) return null;
    if (r.status === "ready") return r.url;
    await new Promise((res) => setTimeout(res, 5000));
  }
  return null;
}

let idx = 0;
async function worker() {
  while (idx < todo.length) {
    const p = todo[idx++];
    started++;
    let url: string | null = null;
    for (let attempt = 0; attempt <= MAX_RETRY && !url; attempt++) {
      url = await runOne(p);
      if (!url && attempt < MAX_RETRY) await new Promise((r) => setTimeout(r, 2000));
    }
    finished++;
    const mins = ((Date.now() - t0) / 60000).toFixed(0);
    if (url) { urls[p.sku] = url; saveUrls(); console.log(`✅ ${p.sku} ${p.name.slice(0, 22).padEnd(22)} [${Object.keys(urls).length}/${all.length}] ${mins}m`); }
    else { fails.push(p.sku); fs.writeFileSync(FAILS, JSON.stringify(fails, null, 2)); console.log(`❌ ${p.sku} ${p.name.slice(0, 22)} (gave up)`); }
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
saveUrls();
fs.writeFileSync(FAILS, JSON.stringify(fails, null, 2));
console.log(`\nDONE. rendered:${Object.keys(urls).length}/${all.length}  failed:${fails.length}${fails.length ? "  → " + fails.join(",") : ""}`);
console.log(`elapsed ${((Date.now() - t0) / 60000).toFixed(1)} min`);
