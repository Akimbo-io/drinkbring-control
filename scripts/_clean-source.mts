/**
 * Make a clean, badge-free source image from the shop's OWN product photo, for
 * products whose name resolves to the wrong variant in image search (Debowa's
 * wooden mushroom bottle finds a plain glass Debowa; any "X Mushroom / Gift box"
 * variant is a candidate).
 *
 * The shop photo is the right product but carries the burnt-in DrinkBring badge.
 * composeCleanStudio treats that badge as part of the product silhouette, so it
 * has to come off BEFORE the studio slide is composited — otherwise the bottle
 * shrinks to make room for it and a second badge lands on top.
 *
 *   npx tsx scripts/_clean-source.mts 8222
 *
 * Prints a public storage URL to hand to _regen-product-images.mts --source.
 */
import fs from "node:fs";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}

const { uploadImageBuffer } = await import("../src/lib/social-image");

const CC_BASE = process.env.CLOUDCART_API_BASE!;
const CC_KEY = process.env.CLOUDCART_API_KEY!;
const OPENAI = process.env.OPENAI_API_KEY!;

const productId = process.argv[2];
if (!productId) {
  console.error("usage: npx tsx scripts/_clean-source.mts <cloudcart-product-id>");
  process.exit(1);
}

const res = await fetch(`${CC_BASE}/products/${productId}?include=images`, {
  headers: { "X-CloudCart-ApiKey": CC_KEY, Accept: "application/vnd.api+json" },
});
if (!res.ok) throw new Error(`CloudCart HTTP ${res.status}`);
const body = (await res.json()) as any;
const name = body.data.attributes.name as string;
const imgs = ((body.included ?? []) as any[])
  .filter((r) => r.type === "images")
  .sort((a, b) => (a.attributes.sort_order ?? 99) - (b.attributes.sort_order ?? 99));
if (imgs.length === 0) throw new Error("product has no image");
const shopUrl = imgs[0].attributes.thumbs["1280x1280"] ?? imgs[0].attributes.src;

console.log(`${name}\n  shop photo: ${shopUrl.split("?")[0]}`);
const shop = Buffer.from(await (await fetch(shopUrl, { headers: { "User-Agent": "Mozilla/5.0" } })).arrayBuffer());

const prompt =
  "Remove the round DrinkBring logo sticker/watermark from this product photo completely, " +
  "leaving no trace — no ring, no shadow, no leftover edge. Keep the product itself EXACTLY " +
  "as it is: identical shape, material, colour and label artwork. Do not alter, translate, " +
  "redraw or invent any text. Do not change the product's proportions and do not substitute a " +
  "different bottle. Plain pure white background, product centered, sharp studio product photo, " +
  "no shadow, no reflection. Square 1:1.";

let plate: Buffer | null = null;
for (const quality of ["medium", "low"]) {
  try {
    const fd = new FormData();
    fd.append("image[]", new File([new Uint8Array(shop)], "shop.jpg", { type: "image/jpeg" }));
    fd.append("prompt", prompt);
    fd.append("model", "gpt-image-2");
    fd.append("size", "1024x1024");
    fd.append("quality", quality);
    fd.append("n", "1");
    const t0 = Date.now();
    const r = await fetch("https://api.openai.com/v1/images/edits", {
      method: "POST",
      headers: { Authorization: `Bearer ${OPENAI}` },
      body: fd,
    });
    if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 140)}`);
    const b64 = (await r.json())?.data?.[0]?.b64_json;
    if (!b64) throw new Error("no image data");
    plate = Buffer.from(b64, "base64");
    console.log(`  cleaned (${quality}, ${((Date.now() - t0) / 1000).toFixed(0)}s)`);
    break;
  } catch (e) {
    console.log(`  ${quality} failed: ${(e as Error).message}`);
  }
}
if (!plate) process.exit(1);

fs.mkdirSync(".out/images", { recursive: true });
fs.writeFileSync(`.out/images/${productId}-source.png`, plate);

const url = await uploadImageBuffer(plate, `catalog/${productId}-manualref`);
if (!url) throw new Error("upload failed");
console.log(`\n  local:  .out/images/${productId}-source.png`);
console.log(`  source: ${url}`);
