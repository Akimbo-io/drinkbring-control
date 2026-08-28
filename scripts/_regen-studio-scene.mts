/**
 * Regenerate the Студио (clean) or Сцена slide for specific flagged products of
 * the review batch, optionally from a hand-picked source photo, and OPTIONALLY
 * patch the batch. Studio = free code compositing; scene = one AI render.
 *
 *   npx tsx scripts/_regen-studio-scene.mts           # regen + save PNGs, no DB write
 *   npx tsx scripts/_regen-studio-scene.mts --write   # also patch imageSlots
 */
import fs from "node:fs";
import path from "node:path";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}

const WRITE = process.argv.includes("--write");
const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const OUT = path.join(process.cwd(), ".out", "regen-studio");
fs.mkdirSync(OUT, { recursive: true });

const { generateProductImages } = await import("../src/lib/catalog-images");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");

const sb = getSupabaseAdminClient();
if (!sb) { console.error("no service role key"); process.exit(1); }

// Each job: which product (SKU), which slide, and a hand-picked clean source
// photo (full bottle on white). Studio quality is entirely the source's — the
// auto-search had returned a cropped / dark-background / clear-bottle-eaten shot.
// Jobs are read from .out/studio-jobs.json so the list can be iterated without
// touching this file.
type Job = { sku: string; slide: "clean" | "scene"; source?: string };
const JOBS_FILE = process.env.JOBS_FILE ?? path.join(process.cwd(), ".out", "studio-jobs.json");
const JOBS: Job[] = JSON.parse(fs.readFileSync(JOBS_FILE, "utf8"));

// Optional: regenerate a single SKU only (e.g. to retry one with AI studio mode).
const ONLY_SKU = process.env.ONLY_SKU;
const JOBS_TO_RUN = ONLY_SKU ? JOBS.filter((j) => j.sku === ONLY_SKU) : JOBS;

const { data: batch, error } = await sb
  .from("catalog_review_batches").select("state").eq("id", BATCH_ID).single();
if (error || !batch) { console.error("load batch failed", error?.message); process.exit(1); }
// deno-lint-ignore no-explicit-any
const state = (batch as { state: any }).state;
const rows: Array<{ sku: string | null; name: string; category: string | null; imageSlots?: Record<string, string> }> =
  state.rows;

let changed = 0;
for (const job of JOBS_TO_RUN) {
  const row = rows.find((r) => r.sku === job.sku);
  if (!row) { console.log(`⚠️ ${job.sku} не е в партидата`); continue; }
  const t0 = Date.now();
  const res = await generateProductImages(
    { name: row.name, sku: row.sku, category: row.category },
    null,
    { slides: [job.slide], sourceRef: job.source },
  );
  const secs = ((Date.now() - t0) / 1000).toFixed(0);
  const url = res.slides[job.slide];
  if (url) {
    console.log(`✅ ${job.sku} ${job.slide.padEnd(5)} ${row.name.slice(0, 34).padEnd(34)} ${secs}s${res.paidSlides.includes(job.slide) ? " · платено" : " · безплатно"}`);
    try {
      const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
      fs.writeFileSync(path.join(OUT, `${job.sku}-${job.slide}.png`), buf);
    } catch {}
    if (WRITE) {
      row.imageSlots = { ...(row.imageSlots ?? {}), [job.slide]: url };
      changed++;
    }
  } else {
    console.log(`❌ ${job.sku} ${job.slide} — ${res.slides[job.slide] ?? res.error ?? "no url"}`);
  }
}

if (WRITE && changed) {
  const { error: upErr } = await sb
    .from("catalog_review_batches")
    .update({ state } as never)
    .eq("id", BATCH_ID);
  if (upErr) { console.error("patch failed", upErr.message); process.exit(1); }
  console.log(`\n💾 Обнових ${changed} слайда в партидата.`);
} else {
  console.log(`\n(само преглед — пусни с --write за да запишеш)`);
}
console.log(`PNG-та: ${OUT}`);
