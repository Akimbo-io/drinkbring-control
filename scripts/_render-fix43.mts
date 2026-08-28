/**
 * Render + upload the 41 re-fixed slides (from .out/fix43-sources.json) to their
 * own storage keys catalog/<sku>-clean.png. Saves .out/fix43-urls.json for apply.
 *   npx tsx scripts/_render-fix43.mts
 */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
process.env.CATALOG_STUDIO_MAXW ??= "0.70";
process.env.CATALOG_STUDIO_TOP ??= "0.16";
process.env.CATALOG_STUDIO_BASE ??= "0.80";
process.env.CATALOG_STUDIO_BADGE_DODGE ??= "0";
const { composeStudioNoKey } = await import("../src/lib/studio-nokey");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;

const sources = JSON.parse(fs.readFileSync(".out/fix43-sources.json", "utf8")) as Record<string, string>;
const urls: Record<string, string> = {};
const fails: string[] = [];
for (const [sku, src] of Object.entries(sources)) {
  let buf: Buffer | null = null;
  try { const r = await fetch(src, { headers: { "user-agent": "Mozilla/5.0" } }); if (r.ok) buf = await composeStudioNoKey(Buffer.from(await r.arrayBuffer())); } catch {}
  if (!buf) { fails.push(sku); console.log(`${sku} FAIL`); continue; }
  const key = `catalog/${sku}-clean.png`;
  const { error } = await sb.storage.from("media").upload(key, buf, { contentType: "image/png", upsert: true });
  if (error) { fails.push(sku); console.log(`${sku} UPLOAD ERR ${error.message}`); continue; }
  urls[sku] = `${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`;
  console.log(`${sku} ok`);
}
fs.writeFileSync(".out/fix43-urls.json", JSON.stringify(urls, null, 2));
console.log(`\nuploaded ${Object.keys(urls).length}/${Object.keys(sources).length}  fails: ${fails.join(", ") || "none"}`);
