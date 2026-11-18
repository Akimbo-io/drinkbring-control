/** Regenerate the СЦЕНА slide for SKU 4 (Four Roses Small Batch) from its clean
 *  studio bottle. Backs up the current scene first, then submits + polls the kie
 *  job, saves the new scene locally + its fresh URL. Does NOT touch the batch. */
import fs from "node:fs";
import path from "node:path";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const OUT = path.join(process.cwd(), ".out", "scene-r2");
fs.mkdirSync(OUT, { recursive: true });
const { submitCatalogScene, pollCatalogScene } = await import("../src/lib/catalog-images");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const MEDIA = "media";
const pub = (key: string) => sb.storage.from(MEDIA).getPublicUrl(key).data.publicUrl;

// Back up the current scene so we can revert if the regen is worse.
try {
  const old = await fetch(`${pub("catalog/4-scene.png")}?v=${Date.now()}`);
  if (old.ok) { fs.writeFileSync(path.join(OUT, "4-old.png"), Buffer.from(await old.arrayBuffer())); console.log("backed up old scene"); }
} catch {}

const product = { name: "Уиски 4 РОЗИ СМОЛ БАТЧ 0.7/45", sku: "4", category: "Американско уиски / Бърбън" };
const cleanUrl = `${pub("catalog/4-clean.png")}?v=${Date.now()}`;

const sub = await submitCatalogScene(product, null, cleanUrl);
if (!sub.ok) { console.log("submit failed:", sub.error); process.exit(1); }
console.log("submitted:", sub.taskId.slice(0, 40));

let finalUrl = "";
for (let i = 0; i < 66; i++) {
  const p = await pollCatalogScene(product, null, sub.taskId);
  if (!p.ok) { console.log("poll error:", p.error); process.exit(1); }
  if (p.status === "ready") { finalUrl = p.url; console.log(`ready (${p.paid ? "paid kie" : "free"})`); break; }
  await new Promise((r) => setTimeout(r, 5000));
  if (i % 4 === 0) console.log(`  ...polling ${i}`);
}
if (!finalUrl) { console.log("timed out"); process.exit(1); }
try { fs.writeFileSync(path.join(OUT, "4-new.png"), Buffer.from(await (await fetch(finalUrl)).arrayBuffer())); } catch {}
fs.writeFileSync(path.join(OUT, "url.txt"), finalUrl);
console.log("new scene:", finalUrl);
