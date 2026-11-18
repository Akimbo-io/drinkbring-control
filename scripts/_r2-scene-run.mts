/**
 * LIVE scene run: render the house-style scene (badge-free) for all 189 products
 * and repoint each row's imageSlots.scene in the batch THE MOMENT it finishes, so
 * Frina sees them populate live. Each DB write re-reads the fresh batch and only
 * touches the scene slot (merge), so it never clobbers her other edits.
 *
 * - Worker pool (concurrency), per-product retries, resumable via urls.json.
 * - Debounced merge-writer flushes pending scene pointers every few seconds.
 * - Seeds the 5 already-rendered test scenes immediately for instant content.
 *
 *   npx tsx scripts/_r2-scene-run.mts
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
const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const CONCURRENCY = 16;
const MAX_RETRY = 2;
const SEED = ["4", "23726", "23714", "23986", "23500"]; // already-rendered test scenes

const { submitCatalogScene, pollCatalogScene } = await import("../src/lib/catalog-images");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const pub = (key: string) => sb.storage.from("media").getPublicUrl(key).data.publicUrl;

type P = { sku: string; name: string; category: string | null; clean: string | null };
const all = (JSON.parse(fs.readFileSync(path.join(OUT, "products.json"), "utf8")) as P[]).filter((p) => p.clean);
const urls: Record<string, string> = fs.existsSync(URLS) ? JSON.parse(fs.readFileSync(URLS, "utf8")) : {};
const todo = all.filter((p) => !urls[p.sku]);
console.log(`total:${all.length}  done:${Object.keys(urls).length}  to render:${todo.length}  concurrency:${CONCURRENCY}`);

// ---- live merge-writer ----
let dirty = new Map<string, string>();
let writing = false;
let applied = 0;
async function flush(): Promise<void> {
  if (writing || dirty.size === 0) return;
  writing = true;
  const batch = dirty; dirty = new Map();
  try {
    const { data, error } = await sb.from("catalog_review_batches").select("state").eq("id", BATCH_ID).single();
    if (error || !data) throw new Error(error?.message ?? "load fail");
    // deno-lint-ignore no-explicit-any
    const state = (data as any).state;
    let n = 0;
    // deno-lint-ignore no-explicit-any
    for (const r of state.rows as any[]) {
      if (r.sku && batch.has(r.sku)) {
        r.imageSlots = { ...(r.imageSlots ?? {}), scene: batch.get(r.sku) };
        if (r.imageIssues?.scene) delete r.imageIssues.scene;
        n++;
      }
    }
    const { error: upErr } = await sb.from("catalog_review_batches").update({ state } as never).eq("id", BATCH_ID);
    if (upErr) throw new Error(upErr.message);
    applied += n;
    console.log(`   💾 applied ${n} scene(s) to queue (total applied ${applied})`);
  } catch (e) {
    for (const [k, v] of batch) if (!dirty.has(k)) dirty.set(k, v); // requeue on failure
    console.log(`   ⚠️ flush failed, will retry: ${(e as Error).message}`);
  } finally { writing = false; }
}
const timer = setInterval(() => { void flush(); }, 3000);

// Seed the 5 test scenes right away.
for (const sku of SEED) if (all.some((p) => p.sku === sku)) dirty.set(sku, `${pub(`catalog/${sku}-scene.png`)}?v=${Date.now()}`);
await flush();

// ---- render pool ----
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
const fails: string[] = [];
let idx = 0;
const t0 = Date.now();
async function worker() {
  while (idx < todo.length) {
    const p = todo[idx++];
    let url: string | null = null;
    for (let a = 0; a <= MAX_RETRY && !url; a++) { url = await runOne(p); if (!url && a < MAX_RETRY) await new Promise((r) => setTimeout(r, 2000)); }
    const mins = ((Date.now() - t0) / 60000).toFixed(0);
    if (url) { urls[p.sku] = url; saveUrls(); dirty.set(p.sku, url); console.log(`✅ ${p.sku} ${p.name.slice(0, 22).padEnd(22)} [${Object.keys(urls).length}/${all.length}] ${mins}m`); }
    else { fails.push(p.sku); console.log(`❌ ${p.sku} ${p.name.slice(0, 22)} (gave up)`); }
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

// final flush
clearInterval(timer);
while (dirty.size > 0 || writing) { await flush(); await new Promise((r) => setTimeout(r, 1000)); }
fs.writeFileSync(path.join(OUT, "fails.json"), JSON.stringify(fails, null, 2));
console.log(`\nDONE. rendered ${Object.keys(urls).length}/${all.length} · applied ${applied} · failed ${fails.length}${fails.length ? " → " + fails.join(",") : ""} · ${((Date.now() - t0) / 60000).toFixed(1)}min`);
