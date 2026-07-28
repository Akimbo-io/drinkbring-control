/** Upload the round-2 review montages to Supabase so the operator can view the
 *  before/after in a browser. Prints public URLs. */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const MEDIA = "media";
const FILES: Array<[string, string]> = [
  [".out/brand-r2/review-1.png", "r2-brands-1"],
  [".out/brand-r2/review-2.png", "r2-brands-2"],
  [".out/brand-r2/review-3.png", "r2-brands-3"],
  [".out/contact/clean-1.png", "r2-bottles-before"],
  [".out/bottle-r2/review.png", "r2-bottles-after"],
  [".out/shadow-cmp.png", "r2-shadow-demo"],
];
for (const [p, name] of FILES) {
  if (!fs.existsSync(p)) { console.log(`skip ${p}`); continue; }
  const key = `catalog/_review/${name}.png`;
  await sb.storage.from(MEDIA).upload(key, fs.readFileSync(p), { contentType: "image/png", upsert: true });
  console.log(`${name}: ${sb.storage.from(MEDIA).getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
}
