/**
 * For box+bottle sources (the manufacturer packshot puts the gift box on the
 * left, the bottle on the right), crop to the bottle then run the free studio
 * compositor. Saves locally + uploads to catalog/<sku>-clean.png.
 *
 *   npx tsx scripts/_crop-box-studio.mts
 */
import fs from "node:fs";
import path from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}

const OUT = path.join(process.cwd(), ".out", "regen-studio");
fs.mkdirSync(OUT, { recursive: true });
const { composeCleanStudio } = await import("../src/lib/catalog-images");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient();
if (!sb) { console.error("no service role key"); process.exit(1); }

// Crop = the bottle's x-window as a fraction of source width [start, end].
const JOBS = [
  { sku: "24056", url: "https://mydrinx.shop/cdn/shop/products/867b196ebc60c1003835bc1d6d86f276a24f6527651f0bee2fb8db3a5d4790a5.jpg?v=1710783120&width=1500", crop: [0.5, 1.0] },
  { sku: "24002", url: "https://cdn11.bigcommerce.com/s-e8lbekfe7c/images/stencil/1024w/attribute_rule_images/44103_source_1779292875.jpg?compression=lossy", crop: [0.56, 1.0] },
];

for (const j of JOBS) {
  const buf = Buffer.from(await (await fetch(j.url, {
    headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
  })).arrayBuffer());
  const img = await loadImage(buf);
  const x0 = Math.round(img.width * j.crop[0]);
  const cw = Math.round(img.width * (j.crop[1] - j.crop[0]));
  const cv = createCanvas(cw, img.height);
  const ctx = cv.getContext("2d");
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, cw, img.height); // solid white so corners key
  ctx.drawImage(img, x0, 0, cw, img.height, 0, 0, cw, img.height);
  const cropped = cv.toBuffer("image/png");

  const composed = await composeCleanStudio(cropped);
  if (!composed) { console.log(`❌ ${j.sku} composeCleanStudio returned null`); continue; }
  const key = `catalog/${j.sku}-clean.png`;
  const { error } = await sb.storage.from("media").upload(key, composed, { contentType: "image/png", upsert: true });
  if (error) { console.log(`❌ ${j.sku} upload: ${error.message}`); continue; }
  fs.writeFileSync(path.join(OUT, `${j.sku}-clean.png`), composed);
  console.log(`✅ ${j.sku} cropped+composed → ${key}`);
}
