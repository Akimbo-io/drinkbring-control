/** Retry the 2 brand picks that were rejected: try several candidate indices in
 *  preference order, keep the first that downloads AND composes on white. */
import fs from "node:fs";
import path from "node:path";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const OUT = path.join(process.cwd(), ".out", "brand-r2");
const { composeBrandSlide } = await import("../src/lib/brand-logo");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const MEDIA = "media";
const map = JSON.parse(fs.readFileSync(".out/brand-serp/map.json", "utf8")) as Record<string, Array<{ idx: number; original: string }>>;

const TRY: Record<string, number[]> = {
  "24559": [6, 0, 1, 2, 3, 4], // Gin Mare
  "23849": [3, 1, 0, 2, 6],    // Nomad Outland
};

const urls = JSON.parse(fs.readFileSync(".out/brand-r2/urls.json", "utf8")) as Record<string, string>;

for (const [sku, order] of Object.entries(TRY)) {
  let done = false;
  for (const idx of order) {
    const cand = map[sku]?.find((c) => c.idx === idx);
    if (!cand?.original) continue;
    try {
      const r = await fetch(cand.original, { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36" } });
      if (!r.ok) { console.log(`   ${sku} #${idx} fetch ${r.status}`); continue; }
      const buf = Buffer.from(await r.arrayBuffer());
      const slide = await composeBrandSlide(buf);
      const key = `catalog/${sku}-brand.png`;
      await sb.storage.from(MEDIA).upload(key, slide, { contentType: "image/png", upsert: true });
      fs.writeFileSync(path.join(OUT, `${sku}.png`), slide);
      urls[sku] = `${sb.storage.from(MEDIA).getPublicUrl(key).data.publicUrl}?v=${Date.now()}`;
      console.log(`✅ ${sku}  logo #${idx}  (retry ok)`);
      done = true;
      break;
    } catch (e) {
      console.log(`   ${sku} #${idx} rejected: ${(e as Error).message}`);
    }
  }
  if (!done) console.log(`❌ ${sku} — all candidates rejected`);
}
fs.writeFileSync(".out/brand-r2/urls.json", JSON.stringify(urls, null, 2));
console.log(`\nnow ${Object.keys(urls).length}/13 brand slides ready`);
