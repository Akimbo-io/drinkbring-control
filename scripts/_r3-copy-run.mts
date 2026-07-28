/**
 * Polish the copy for ALL products in the batch: Bulgarian proofread + keyword
 * CTA + source note (copy-polish.ts). Applies to the batch LIVE per product
 * (debounced merge-writer re-reads fresh state, only touches r.description, so it
 * never clobbers Frina's edits). Worker pool, retries, resumable via polished.json.
 *
 *   npx tsx scripts/_r3-copy-run.mts
 *   ONLY_LIQUEUR=1 npx tsx scripts/_r3-copy-run.mts   # just ликьор/вермут
 */
import fs from "node:fs";
import path from "node:path";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const OUT = path.join(process.cwd(), ".out", "copy-all");
fs.mkdirSync(OUT, { recursive: true });
const DONE = path.join(OUT, "polished.json");
const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const CONCURRENCY = 6;

const { polishProductCopy } = await import("../src/lib/copy-polish");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;

const { data } = await sb.from("catalog_review_batches").select("state").eq("id", BATCH_ID).single();
// deno-lint-ignore no-explicit-any
const rows: any[] = (data as any).state.rows;
const onlyLiq = process.env.ONLY_LIQUEUR === "1";
const ctaOnly = process.env.CTA_ONLY === "1"; // re-append CTA/source only, skip the LLM proofread
const targets = rows.filter((r) => r.sku && (r.description ?? "").trim() && (!onlyLiq || (r.category ?? "").toLowerCase().includes("ликьор")));
const done: Record<string, string> = ctaOnly || !fs.existsSync(DONE) ? {} : JSON.parse(fs.readFileSync(DONE, "utf8"));
const todo = ctaOnly ? targets : targets.filter((r) => !done[r.sku]);
console.log(`targets:${targets.length}  ${ctaOnly ? "CTA-only refresh" : `already polished:${Object.keys(done).length}`}  to do:${todo.length}  concurrency:${CONCURRENCY}`);

// ---- live merge-writer ----
let dirty = new Map<string, string>();
let writing = false, applied = 0;
async function flush(): Promise<void> {
  if (writing || dirty.size === 0) return;
  writing = true;
  const batch = dirty; dirty = new Map();
  try {
    const { data: d, error } = await sb.from("catalog_review_batches").select("state").eq("id", BATCH_ID).single();
    if (error || !d) throw new Error(error?.message ?? "load fail");
    // deno-lint-ignore no-explicit-any
    const state = (d as any).state;
    let n = 0;
    // deno-lint-ignore no-explicit-any
    for (const r of state.rows as any[]) if (r.sku && batch.has(r.sku)) { r.description = batch.get(r.sku); n++; }
    const { error: upErr } = await sb.from("catalog_review_batches").update({ state } as never).eq("id", BATCH_ID);
    if (upErr) throw new Error(upErr.message);
    applied += n;
    console.log(`   💾 applied ${n} (total ${applied})`);
  } catch (e) {
    for (const [k, v] of batch) if (!dirty.has(k)) dirty.set(k, v);
    console.log(`   ⚠️ flush retry: ${(e as Error).message}`);
  } finally { writing = false; }
}
const timer = setInterval(() => { void flush(); }, 4000);

function save() { fs.writeFileSync(DONE, JSON.stringify(done, null, 2)); }
let idx = 0;
const t0 = Date.now();
async function worker() {
  while (idx < todo.length) {
    const r = todo[idx++];
    let out: string | null = null;
    for (let a = 0; a < 3 && !out; a++) {
      try { out = await polishProductCopy({ sku: r.sku, name: r.name, subheading: r.subheading ?? null, brand: r.brand ?? r.linkedBrand ?? null, description: r.description }, { proofread: !ctaOnly }); }
      catch { out = null; if (a < 2) await new Promise((x) => setTimeout(x, 1500)); }
    }
    if (out) { done[r.sku] = out; save(); dirty.set(r.sku, out); console.log(`✅ ${r.sku} ${String(r.name).slice(0, 24)} [${Object.keys(done).length}/${targets.length}] ${((Date.now() - t0) / 60000).toFixed(1)}m`); }
    else console.log(`❌ ${r.sku} ${String(r.name).slice(0, 24)}`);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
clearInterval(timer);
while (dirty.size > 0 || writing) { await flush(); await new Promise((r) => setTimeout(r, 800)); }
console.log(`\nDONE. polished ${Object.keys(done).length}/${targets.length} · applied ${applied} · ${((Date.now() - t0) / 60000).toFixed(1)}min`);
