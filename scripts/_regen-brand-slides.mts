/**
 * Regenerate the Марка (brand) slide for specific products of the review batch,
 * per-product (new no-reuse code), and OPTIONALLY patch the batch state.
 *
 *   npx tsx scripts/_regen-brand-slides.mts               # regen + save PNGs to .out, no DB write
 *   npx tsx scripts/_regen-brand-slides.mts --write       # also patch the batch row's imageSlots.brand
 *
 * SKUs are listed below. Each is re-resolved from its own name (tier1 real logo →
 * tier2 label-lift → tier3 card); nothing is shared across products anymore.
 */
import fs from "node:fs";
import path from "node:path";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}

const WRITE = process.argv.includes("--write");
const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const OUT = path.join(process.cwd(), ".out", "regen-brand");
fs.mkdirSync(OUT, { recursive: true });

const { generateBrandSlide, composeBrandNameSlide } = await import("../src/lib/brand-logo");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");

// Every flagged brand → the clean brand-name card with the CORRECT name, keyed
// per SKU. A card always matches the product (unlike the logo search, which
// returned wrong-company marks: Frapin→"frappant", Marie→"MARIE", Arran oval,
// Shanky's Whip→Chivas). Absolut here avoids re-lifting a variant label.
const FORCE_CARD: Record<string, string> = {
  "22692": "Marie Brizard",
  "23726": "Absolut",
  "22041": "Absolut",
  "23448": "Arran",
  "24077": "Woodford Reserve",
  "24093": "Flor de Caña",
  "24002": "Frapin",
  "23747": "Chivas Regal",
  "1174": "Chivas Regal",
  "24122": "Chivas Regal",
  "23685": "Chivas Regal",
  "24080": "Chivas Regal",
  "23746": "Royal Salute",
  "22725": "Shanky's Whip",
};

const sb = getSupabaseAdminClient();
if (!sb) { console.error("no service role key"); process.exit(1); }

// Pull the batch, find the rows we care about by SKU.
const { data: batch, error } = await sb
  .from("catalog_review_batches")
  .select("state")
  .eq("id", BATCH_ID)
  .single();
if (error || !batch) { console.error("load batch failed", error?.message); process.exit(1); }

// deno-lint-ignore no-explicit-any
const state = (batch as { state: any }).state;
const rows: Array<{ id: string; name: string; sku: string | null; imageSlots?: Record<string, string> }> =
  state.rows;

// Regenerate exactly the flagged brands (the FORCE_CARD keys).
const targets = rows.filter((r) => r.sku && FORCE_CARD[r.sku]);

console.log(`Ще прегенерирам ${targets.length} марки:\n` + targets.map((t) => ` · ${t.sku ?? "—"}  ${t.name}`).join("\n"));

let changed = 0;
for (const r of targets) {
  const keyBase = `catalog/${r.sku ?? r.id}-brand`;
  const t0 = Date.now();
  const forced = r.sku ? FORCE_CARD[r.sku] : undefined;
  let url: string | null = null;
  let paid = false;

  if (forced) {
    // Force the clean brand-name card (skip the wrong-company logo search).
    const card = await composeBrandNameSlide(forced);
    const key = `${keyBase}.png`;
    const { error: upErr } = await sb.storage
      .from("media")
      .upload(key, card, { contentType: "image/png", upsert: true });
    if (!upErr) url = `${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`;
  } else {
    // No source ref → tier1 (real logo by brand name) or tier3 (card). Right for
    // a known brand like Absolut; a label-lift would re-introduce per-variant text.
    const res = await generateBrandSlide(r.name, keyBase);
    if ("url" in res) { url = res.url; paid = Boolean(res.paid); }
    else console.log(`❌ ${r.sku ?? "—"}  ${r.name.slice(0, 40)} — ${res.error}`);
  }

  const secs = ((Date.now() - t0) / 1000).toFixed(0);
  if (url) {
    console.log(`✅ ${r.sku ?? "—"}  ${r.name.slice(0, 40).padEnd(40)} ${secs}s${forced ? " · карта" : ""}${paid ? " · платено" : ""}`);
    try {
      const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
      fs.writeFileSync(path.join(OUT, `${r.sku ?? r.id}-brand.png`), buf);
    } catch {}
    if (WRITE) {
      r.imageSlots = { ...(r.imageSlots ?? {}), brand: url };
      changed++;
    }
  }
}

if (WRITE && changed) {
  const { error: upErr } = await sb
    .from("catalog_review_batches")
    // Admin client is untyped (no generated DB types) → payload infers as `never`.
    .update({ state } as never)
    .eq("id", BATCH_ID);
  if (upErr) { console.error("patch failed", upErr.message); process.exit(1); }
  console.log(`\n💾 Обнових ${changed} марки в партидата.`);
} else {
  console.log(`\n(само преглед — пусни с --write за да запишеш в партидата)`);
}
console.log(`PNG-та: ${OUT}`);
