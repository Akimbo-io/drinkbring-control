/** Round-2 product shots: compose the 8 hand-picked bare bottles through the
 *  clear-glass studio composer, upload to catalog/<sku>-clean.png (safe to
 *  overwrite; batch pointers untouched). Saves local copies for review. */
import fs from "node:fs";
import path from "node:path";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
process.env.CATALOG_STUDIO_MAXW ??= "0.70";
process.env.CATALOG_STUDIO_TOP ??= "0.16";
process.env.CATALOG_STUDIO_BASE ??= "0.80";
process.env.CATALOG_STUDIO_BADGE_DODGE ??= "0";
const OUT = path.join(process.cwd(), ".out", "bottle-r2");
fs.mkdirSync(OUT, { recursive: true });
const { composeStudioNoKey } = await import("../src/lib/studio-nokey");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const MEDIA = "media";
const map = JSON.parse(fs.readFileSync(".out/bottle-serp/map.json", "utf8")) as Record<string, Array<{ idx: number; original: string }>>;

const PICKS: Record<string, number> = {
  "22725": 0, "24097": 0, "24546": 0, "24067": 0, "24098": 3, "24287": 1, "22041": 0, "23981": 0,
};

const urls: Record<string, string> = {};
for (const [sku, idx] of Object.entries(PICKS)) {
  const cand = map[sku]?.find((c) => c.idx === idx);
  if (!cand?.original) { console.log(`❌ ${sku} no #${idx}`); continue; }
  try {
    const r = await fetch(cand.original, { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36" } });
    if (!r.ok) throw new Error(`fetch ${r.status}`);
    const buf = await composeStudioNoKey(Buffer.from(await r.arrayBuffer()));
    if (!buf) throw new Error("compose returned null");
    const key = `catalog/${sku}-clean.png`;
    await sb.storage.from(MEDIA).upload(key, buf, { contentType: "image/png", upsert: true });
    fs.writeFileSync(path.join(OUT, `${sku}.png`), buf);
    urls[sku] = `${sb.storage.from(MEDIA).getPublicUrl(key).data.publicUrl}?v=${Date.now()}`;
    console.log(`✅ ${sku}  #${idx}`);
  } catch (e) {
    console.log(`❌ ${sku}  #${idx}  ${(e as Error).message}`);
  }
}
fs.writeFileSync(".out/bottle-r2/urls.json", JSON.stringify(urls, null, 2));
console.log(`\n${Object.keys(urls).length}/${Object.keys(PICKS).length} composed → .out/bottle-r2/urls.json`);
