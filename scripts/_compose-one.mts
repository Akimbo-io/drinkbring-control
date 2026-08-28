/**
 * Compose ONE clean studio slide from a LOCAL image file (a hand-picked / pasted
 * source), at the locked studio geometry, and upload a preview. Proves a source
 * before we wire it into the batch. Touches nothing live.
 *
 *   node --... via tsx:
 *   SRC=path.png SKU=22923 npx tsx scripts/_compose-one.mts
 */
import fs from "node:fs";
import path from "node:path";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}

// Locked studio geometry.
process.env.CATALOG_STUDIO_MAXW ??= "0.70";
process.env.CATALOG_STUDIO_TOP ??= "0.16";
process.env.CATALOG_STUDIO_BASE ??= "0.80";
process.env.CATALOG_STUDIO_BADGE_DODGE ??= "0";

const SRC = process.env.SRC!;
const SKU = process.env.SKU ?? "test";
const OUT = path.join(process.cwd(), ".out", "one");
fs.mkdirSync(OUT, { recursive: true });

const { composeCleanStudio } = await import("../src/lib/catalog-images");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient();

const srcBuf = SRC.startsWith("http")
  ? Buffer.from(await (await fetch(SRC, { headers: { "user-agent": "Mozilla/5.0" } })).arrayBuffer())
  : fs.readFileSync(SRC);

const out = await composeCleanStudio(srcBuf);
if (!out) { console.error("composeCleanStudio returned NULL (source not product-on-white)"); process.exit(1); }
const localPath = path.join(OUT, `${SKU}.png`);
fs.writeFileSync(localPath, out);
console.log(`saved ${localPath}`);

if (sb) {
  const key = `catalog/_review/one-${SKU}.png`;
  const { error } = await sb.storage.from("media").upload(key, out, { contentType: "image/png", upsert: true });
  if (!error) console.log(`🔗 ${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
  else console.error("upload failed", error.message);
}
