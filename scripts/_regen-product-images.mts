/**
 * Regenerate the full 3-slide catalog image set (Студио · Марка · Сцена) for
 * products that already exist in the shop — the same path /catalog runs on
 * upload, so the output is house-style by construction.
 *
 * Takes CloudCart url handles, product URLs, or numeric product ids:
 *
 *   npx tsx scripts/_regen-product-images.mts bio-balthazar-grenache-noir
 *   npx tsx scripts/_regen-product-images.mts https://drinkbring.com/product/xxx 5393
 *   npx tsx scripts/_regen-product-images.mts --file products.txt
 *
 * IMPORTANT — do NOT pass the shop's own photo as the source. `/catalog` looks
 * its own source up (findProductSourceImage → a clean transparent cutout) and
 * white-keys THAT. Hand-feeding the CloudCart photo carries its watermark
 * (e.g. Vivino, or the burnt-in DrinkBring badge) straight into the studio slide.
 *
 * `--source <url>` pins the source for the NEXT handle in the list, for products
 * whose name matches a different variant in image search (e.g. Debowa's wooden
 * mushroom bottle resolving to a plain glass Debowa). Use a clean, badge-free
 * shot — see scripts/_clean-source.mts to make one from the shop's own photo.
 *
 * Writes each slide to .out/images/<handle>/ for review and prints the storage
 * URLs. It does NOT touch CloudCart — pushing the new images to the live
 * product is a separate, deliberate step.
 */
import fs from "node:fs";
import path from "node:path";

// Load .env before the libs read process.env. Split on /\r?\n/ — a CRLF .env
// otherwise leaves \r inside every value.
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}

const { generateProductImages } = await import("../src/lib/catalog-images");

const CC_BASE = process.env.CLOUDCART_API_BASE!;
const CC_KEY = process.env.CLOUDCART_API_KEY!;
const OUT_ROOT = path.join(process.cwd(), ".out", "images");

type Target = { id: number; handle: string; name: string; category: string | null };

async function cc(pathAndQuery: string): Promise<any> {
  const res = await fetch(`${CC_BASE}${pathAndQuery}`, {
    headers: { "X-CloudCart-ApiKey": CC_KEY, Accept: "application/vnd.api+json" },
  });
  if (!res.ok) throw new Error(`CloudCart ${pathAndQuery} → HTTP ${res.status}`);
  return res.json();
}

/** Accepts a handle, a full product URL, or a numeric CloudCart product id. */
async function resolveTarget(raw: string): Promise<Target> {
  const arg = raw.trim().replace(/\/+$/, "");
  const handle = /^https?:\/\//i.test(arg) ? (arg.split("/product/")[1] ?? "").split(/[?#]/)[0] : arg;

  const q = /^\d+$/.test(handle)
    ? `/products/${handle}?include=category`
    : `/products?filter[url_handle]=${encodeURIComponent(handle)}&include=category`;
  const body = await cc(q);

  // A filter query returns one resource object; an id query returns the same shape.
  const d = Array.isArray(body.data) ? body.data[0] : body.data;
  if (!d) throw new Error(`not found: ${raw}`);

  const cat =
    (body.included ?? []).find((r: any) => r.type === "categories")?.attributes?.name ?? null;
  return { id: Number(d.id), handle: d.attributes.url_handle, name: d.attributes.name, category: cat };
}

async function save(url: string, file: string): Promise<number> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(file, buf);
  return buf.length;
}

const args = process.argv.slice(2);
const fileIdx = args.indexOf("--file");

// Walk the args so `--source <url> <handle>` binds that url to that one handle.
const inputs: string[] = [];
const pinned = new Map<string, string>();
if (fileIdx >= 0) {
  for (const l of fs.readFileSync(args[fileIdx + 1], "utf8").split(/\r?\n/)) {
    const s = l.trim();
    if (s) inputs.push(s);
  }
} else {
  let nextSource: string | null = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--source") {
      nextSource = args[++i];
      continue;
    }
    if (args[i].startsWith("--")) continue;
    inputs.push(args[i]);
    if (nextSource) {
      pinned.set(args[i], nextSource);
      nextSource = null;
    }
  }
}

if (inputs.length === 0) {
  console.error("usage: npx tsx scripts/_regen-product-images.mts <handle|url|id> [...]");
  process.exit(1);
}

console.log(`Regenerating ${inputs.length} product(s)\n`);
const summary: string[] = [];

for (const [n, raw] of inputs.entries()) {
  const t0 = Date.now();
  let t: Target;
  try {
    t = await resolveTarget(raw);
  } catch (e) {
    console.log(`✗ ${raw} — ${(e as Error).message}\n`);
    summary.push(`✗ ${raw} — not found`);
    continue;
  }

  console.log(`[${n + 1}/${inputs.length}] ${t.name}  (#${t.id} · ${t.category ?? "без категория"})`);

  // No sourceRef unless pinned: let the pipeline find its own clean cutout.
  const sourceRef = pinned.get(raw);
  if (sourceRef) console.log(`  · източник (ръчно): ${sourceRef.split("?")[0]}`);
  const r = await generateProductImages(
    { name: t.name, category: t.category },
    t.id,
    sourceRef ? { sourceRef } : {},
  );

  if (!r.ok) {
    console.log(`  ✗ ${r.error}\n`);
    summary.push(`✗ ${t.name} — ${r.error}`);
    continue;
  }

  const dir = path.join(OUT_ROOT, t.handle);
  fs.mkdirSync(dir, { recursive: true });
  const order: Array<["clean" | "brand" | "scene", string]> = [
    ["clean", "1-studio"],
    ["brand", "2-brand"],
    ["scene", "3-scene"],
  ];
  for (const [slide, label] of order) {
    const url = r.slides[slide];
    if (!url) {
      console.log(`  · ${label.padEnd(9)} — липсва`);
      continue;
    }
    const kb = Math.round((await save(url, path.join(dir, `${label}.png`))) / 1024);
    console.log(`  ✓ ${label.padEnd(9)} ${String(kb).padStart(5)} kB  ${url.split("?")[0]}`);
  }
  for (const w of r.warnings ?? []) console.log(`  ! ${w}`);

  const secs = ((Date.now() - t0) / 1000).toFixed(0);
  console.log(`  → ${dir}   (${secs}s, платени: ${r.paidSlides.join(", ") || "нищо"})\n`);
  summary.push(`✓ ${t.name} — ${Object.keys(r.slides).length}/3 · ${secs}s`);
}

console.log("─".repeat(60));
for (const s of summary) console.log(s);
console.log(`\nReview: ${OUT_ROOT}`);
