/** Source + compose Phraya Gold rum (sku 23501), upload + preview. */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
process.env.CATALOG_STUDIO_MAXW ??= "0.70";
process.env.CATALOG_STUDIO_TOP ??= "0.16";
process.env.CATALOG_STUDIO_BASE ??= "0.80";
process.env.CATALOG_STUDIO_BADGE_DODGE ??= "0";
process.env.CATALOG_SOURCE_GATE_BUDGET = "16";
const { findProductSourceImage } = await import("../src/lib/image-search");
const { composeStudioNoKey } = await import("../src/lib/studio-nokey");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;

const url = await findProductSourceImage("Phraya Gold deep matured rum Thailand", "rum");
console.log("source:", url);
if (!url) { console.log("NONE"); process.exit(0); }
const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" } });
const buf = await composeStudioNoKey(Buffer.from(await r.arrayBuffer()));
if (!buf) { console.log("compose FAIL"); process.exit(0); }
fs.writeFileSync(`${process.env.CLAUDE_JOB_DIR}/tmp/phraya.png`, buf);
const key = "catalog/23501-clean.png";
await sb.storage.from("media").upload(key, buf, { contentType: "image/png", upsert: true });
const pub = `${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`;
fs.writeFileSync(".out/phraya-url.txt", pub);
fs.writeFileSync(".out/phraya-src.txt", url);
console.log("uploaded:", pub);
