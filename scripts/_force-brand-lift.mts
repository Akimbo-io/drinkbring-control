/**
 * Force the tier-2 AI label-lift for specific brand slides, bypassing tier-1
 * (the standalone-logo fetch). Needed when tier-1 returns a real-but-unusable
 * logo — e.g. Michter's, whose wordmark is WHITE and vanishes on the white plate,
 * leaving only two red stars. The AI lift reproduces the real mark in dark ink.
 *
 *   npx tsx scripts/_force-brand-lift.mts
 */
import fs from "node:fs";
import path from "node:path";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}

const OUT = path.join(process.cwd(), ".out", "brand-real");
fs.mkdirSync(OUT, { recursive: true });

const { generateImageFromRef } = await import("../src/lib/social-image");

// Same prompt generateBrandSlide's tier 2 uses (brandMarkPrompt is not exported).
const brandMarkPrompt = (brand: string) =>
  `Reproduce ONLY the front-label branding of this drink as a clean brand logo card. ` +
  `Extract the "${brand}" brand-name wordmark and its illustrated emblem or crest (if the label has one), ` +
  `exactly as printed on the label — identical typography, identical illustration, identical spelling. ` +
  `Do NOT change, translate, or invent any text. Do NOT include any vintage year, volume, ABV, appellation, ` +
  `grape variety, or other small print — only the brand wordmark and its emblem. ` +
  `Present it large, flat, front-on, horizontally centered on a plain pure white background. ` +
  `Do NOT show the bottle, cork, or glass. Square 1:1, crisp, high-contrast.`;

const B = "https://aiyosscshyvsozookfeb.supabase.co/storage/v1/object/public/media/catalog";
const JOBS = [
  { sku: "23437", brand: "Michter's", clean: `${B}/23437-clean.png` },
  { sku: "23463", brand: "Michter's", clean: `${B}/23463-clean.png` },
];

for (const j of JOBS) {
  const t0 = Date.now();
  const g = await generateImageFromRef(brandMarkPrompt(j.brand), `catalog/${j.sku}-brand`, j.clean);
  const secs = ((Date.now() - t0) / 1000).toFixed(0);
  if ("url" in g) {
    console.log(`✅ ${j.sku} ${j.brand} ${secs}s`);
    try {
      const buf = Buffer.from(await (await fetch(g.url)).arrayBuffer());
      fs.writeFileSync(path.join(OUT, `${j.sku}.png`), buf);
    } catch {}
  } else {
    console.log(`❌ ${j.sku} — ${(g as { error?: string }).error ?? "no url"}`);
  }
}
console.log("done");
