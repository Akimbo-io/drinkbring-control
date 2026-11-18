/**
 * Round-2 brand logos: build the corrected per-product brand slide for each
 * flagged brand and upload to its OWN key catalog/<sku>-brand.png (always safe to
 * overwrite; the batch JSON pointers are NOT touched here — that waits until the
 * review tab is quiet). Two paths:
 *   - PICKS: a hand-picked clean real logo from .out/brand-serp/map.json →
 *     composeBrandSlide directly (no AI, no wrong-entity risk). Falls back to the
 *     natural pipeline if the picked logo won't read on a white plate.
 *   - LIFT: no clean standalone logo (bottles only, or a light-ink wordmark) →
 *     generateBrandSlide self-routes to the tier-2 AI label-lift off the bottle.
 *
 *   npx tsx scripts/_r2-brand-compose.mts
 *   → .out/brand-r2/<sku>.png  + storage catalog/<sku>-brand.png
 */
import fs from "node:fs";
import path from "node:path";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const OUT = path.join(process.cwd(), ".out", "brand-r2");
fs.mkdirSync(OUT, { recursive: true });

const { composeBrandSlide, generateBrandSlide } = await import("../src/lib/brand-logo");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const MEDIA = "media";
const CDN = (key: string) => `${sb.storage.from(MEDIA).getPublicUrl(key).data.publicUrl}`;
const map = JSON.parse(fs.readFileSync(".out/brand-serp/map.json", "utf8")) as Record<string, Array<{ idx: number; original: string }>>;

// Hand-picked clean logos (sku → chosen index in the serp sheet).
const PICKS: Record<string, number> = {
  "22354": 2, // Mateus  — plain MATEUS wordmark
  "24559": 0, // Gin Mare — GIN MARE MEDITERRANEAN GIN
  "24042": 0, // Ostoya   — OSTOYA VODKA
  "24551": 0, // Olmeca   — current blue OLMECA TEQUILA
  "23438": 0, // Michter's — full logo (fixes "barely visible")
  "24028": 6, // Nikka    — NIKKA WHISKY crest (not Taketsuru)
  "23999": 0, // Janneau  — J-shield Grand Armagnac logo
  "23849": 3, // Nomad    — NOMAD OUTLAND WHISKY black-on-white
  "23448": 6, // Arran    — current serif Arran Single Malt
};

// AI-lift off the product's own bottle (sku → {name, cleanKey}).
const LIFT: Record<string, { name: string; cleanKey: string }> = {
  "23502": { name: "ПРЕЗИДЕНТ МАРТИ 15Г. 0.7/40", cleanKey: "catalog/23502-clean.png" },
  "23703": { name: "АБСОЛЮТ ЦИТРОН 0.7/40", cleanKey: "catalog/23703-clean.png" },
  "24543": { name: "АБСОЛЮТ МАНГО 0.7/40", cleanKey: "catalog/24543-clean.png" },
  "24107": { name: "ДЕБОВА ПОЖАРОГАСИТЕЛ 0.7/40", cleanKey: "catalog/24107-clean.png" },
};

async function uploadBrand(sku: string, buf: Buffer): Promise<string> {
  const key = `catalog/${sku}-brand.png`;
  await sb.storage.from(MEDIA).upload(key, buf, { contentType: "image/png", upsert: true });
  fs.writeFileSync(path.join(OUT, `${sku}.png`), buf);
  return `${CDN(key)}?v=${Date.now()}`;
}

const results: Record<string, string> = {};

// --- PICKS ---
for (const [sku, idx] of Object.entries(PICKS)) {
  const cand = map[sku]?.find((c) => c.idx === idx);
  if (!cand) { console.log(`❌ ${sku} no candidate #${idx}`); continue; }
  try {
    const r = await fetch(cand.original, { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36" } });
    if (!r.ok) throw new Error(`fetch ${r.status}`);
    const logoBuf = Buffer.from(await r.arrayBuffer());
    const slide = await composeBrandSlide(logoBuf);
    results[sku] = await uploadBrand(sku, slide);
    console.log(`✅ ${sku}  logo #${idx}  (direct compose)`);
  } catch (e) {
    // The picked logo won't read on a white plate (light-ink wordmark, etc.).
    // Log it so I re-pick a higher-contrast candidate on the next pass.
    console.log(`⚠️  ${sku}  logo #${idx} rejected (${(e as Error).message}) → re-pick needed`);
  }
}

// --- LIFT ---
for (const [sku, { name, cleanKey }] of Object.entries(LIFT)) {
  const cleanUrl = CDN(cleanKey);
  const t0 = Date.now();
  const res = await generateBrandSlide(name, `catalog/${sku}-brand`, cleanUrl);
  const secs = ((Date.now() - t0) / 1000).toFixed(0);
  if ("url" in res) {
    results[sku] = res.url;
    // pull a local copy for the review sheet
    try { fs.writeFileSync(path.join(OUT, `${sku}.png`), Buffer.from(await (await fetch(res.url)).arrayBuffer())); } catch {}
    console.log(`✅ ${sku}  ${secs}s · ${res.paid ? "tier2 AI label-lift" : "tier1 logo"}`);
  } else {
    console.log(`❌ ${sku}  ${secs}s · ${res.error}`);
  }
}

fs.writeFileSync(".out/brand-r2/urls.json", JSON.stringify(results, null, 2));
console.log(`\n${Object.keys(results).length}/${Object.keys(PICKS).length + Object.keys(LIFT).length} done → .out/brand-r2/urls.json`);
