import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const OUT = process.argv[2];
const { createClient } = await import("@supabase/supabase-js");
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

// 1) Is there a cached brand slide for belvedere?
const { data: list } = await sb.storage.from("media").list("catalog/brands", { search: "belvedere" });
console.log("cached brand files matching 'belvedere':", (list ?? []).map(f => `${f.name} (${f.metadata?.size ?? "?"}b, ${f.updated_at ?? "?"})`));
const cachedUrl = sb.storage.from("media").getPublicUrl("catalog/brands/belvedere.png").data.publicUrl;
try {
  const r = await fetch(cachedUrl);
  if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); fs.writeFileSync(`${OUT}/belvedere-cached.png`, b); console.log(`cached slide downloaded: ${(b.length/1024).toFixed(0)}kB -> belvedere-cached.png`); }
  else console.log(`cached slide fetch: HTTP ${r.status}`);
} catch(e){ console.log("cached fetch err", (e as Error).message); }

// 2) What does the brand name + logo search return NOW?
const { extractBrandName, fetchBrandLogo } = await import("../src/lib/brand-logo");
const brand = await extractBrandName("БЕЛВЕДЕРЕ 6/40");
console.log(`\nextractBrandName('БЕЛВЕДЕРЕ 6/40') = "${brand}"`);
const { findLogoImage } = await import("../src/lib/image-search");
const url = await findLogoImage(brand || "Belvedere");
console.log(`findLogoImage("${brand||'Belvedere'}") = ${url ?? "NONE"}`);
if (url) {
  try { const r = await fetch(url); if (r.ok){ const b = Buffer.from(await r.arrayBuffer()); fs.writeFileSync(`${OUT}/belvedere-logo-live.img`, b); console.log(`live logo downloaded: ${(b.length/1024).toFixed(0)}kB -> belvedere-logo-live.img`);} } catch(e){ console.log("live logo fetch err",(e as Error).message);}
}
