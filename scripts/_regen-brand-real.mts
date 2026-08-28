/**
 * Re-generate the Марка (brand) slide for the 14 flagged brands using the
 * NATURAL pipeline — real standalone logo (tier 1) → AI lift of the real label
 * off the product's own bottle (tier 2) → typographic card only if both fail
 * (tier 3). The earlier sweep FORCED tier 3 (a generic text card), which Frina
 * rejected ("i want the real brands"). The fix is to stop forcing, and to hand
 * each product its own clean studio photo as the reference so tier 2 can fire.
 *
 * Uploads each result to its per-product storage key (catalog/<sku>-brand.png),
 * which is ALWAYS safe to overwrite. Does NOT patch the batch JSON pointers —
 * that waits until the review tab is quiet (see the queue clobber gotcha).
 *
 *   npx tsx scripts/_regen-brand-real.mts
 *   → .out/brand-real/<sku>.png  + storage catalog/<sku>-brand.png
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

const { generateBrandSlide } = await import("../src/lib/brand-logo");

// SKU → { name, clean } — name drives brand extraction + the search, clean is
// the reference photo tier 2 lifts the real label off.
const TARGETS: Array<{ sku: string; name: string; clean: string }> = [
  { sku: "23726", name: "АБСОЛЮТ БЛУ 4.5/40", clean: "https://aiyosscshyvsozookfeb.supabase.co/storage/v1/object/public/media/catalog/23726-clean.png" },
  { sku: "22041", name: "АБСОЛЮТ ГРЕЙПФРУТ 1/40", clean: "https://aiyosscshyvsozookfeb.supabase.co/storage/v1/object/public/media/catalog/22041-clean.png" },
  { sku: "23448", name: "АРРАН МАХРИ МУР ПИЙТЕД 0.7/56.20", clean: "https://aiyosscshyvsozookfeb.supabase.co/storage/v1/object/public/media/catalog/23448-clean.png" },
  { sku: "22692", name: "Ликьор MARIE BRIZARD БАНАН 0.7/25", clean: "https://aiyosscshyvsozookfeb.supabase.co/storage/v1/object/public/media/catalog/22692-clean.png" },
  { sku: "24077", name: "УУДФОРД РИЗЪРВ ДАБЪЛ ХО 0.7/45.2", clean: "https://aiyosscshyvsozookfeb.supabase.co/storage/v1/object/public/media/catalog/24077-clean.png" },
  { sku: "24093", name: "ФЛОР ДЕ КАНА 12Г. 0.7/40", clean: "https://aiyosscshyvsozookfeb.supabase.co/storage/v1/object/public/media/catalog/24093-clean.png" },
  { sku: "24002", name: "ФРАПАН СИГАР БЛЕНД ХО 0.7/40", clean: "https://aiyosscshyvsozookfeb.supabase.co/storage/v1/object/public/media/catalog/24002-clean.png" },
  { sku: "23747", name: "ЧИВАС РЕГАЛ 12 г. + ЛЮЛКА 4.5/40", clean: "https://aiyosscshyvsozookfeb.supabase.co/storage/v1/object/public/media/catalog/23747-clean.png" },
  { sku: "1174", name: "ЧИВАС РЕГАЛ 12Г 0.7/40", clean: "https://aiyosscshyvsozookfeb.supabase.co/storage/v1/object/public/media/catalog/1174-clean.png" },
  { sku: "24122", name: "ЧИВАС РЕГАЛ 12Г 1/40 - НОВ", clean: "https://aiyosscshyvsozookfeb.supabase.co/storage/v1/object/public/media/catalog/24122-clean.png" },
  { sku: "23685", name: "ЧИВАС РЕГАЛ 18Г. 0.2/40", clean: "https://aiyosscshyvsozookfeb.supabase.co/storage/v1/object/public/media/catalog/23685-clean.png" },
  { sku: "24080", name: "ЧИВАС РЕГАЛ 21Г. ПОЛО МАЯМИ 0.7/40", clean: "https://aiyosscshyvsozookfeb.supabase.co/storage/v1/object/public/media/catalog/24080-clean.png" },
  { sku: "23746", name: "ЧИВАС РЕГАЛ РОЯЛ САЛЮТ 25Г. 0.7/40", clean: "https://aiyosscshyvsozookfeb.supabase.co/storage/v1/object/public/media/catalog/23746-clean.png" },
  { sku: "22725", name: "ШАНКИС УИП 0.7/33", clean: "https://aiyosscshyvsozookfeb.supabase.co/storage/v1/object/public/media/catalog/22725-clean.png" },
  { sku: "23437", name: "МИХТЪРС РАЙ СИНГЪЛ БАРЕЛ 0.7/42.4", clean: "https://aiyosscshyvsozookfeb.supabase.co/storage/v1/object/public/media/catalog/23437-clean.png" },
  { sku: "23463", name: "МИХТЪРС СОУР МАШ 0.7/43", clean: "https://aiyosscshyvsozookfeb.supabase.co/storage/v1/object/public/media/catalog/23463-clean.png" },
];

// Only these SKUs (comma list) if ONLY_SKU is set — for re-running one brand.
const ONLY = process.env.ONLY_SKU?.split(",").map((s) => s.trim());

let ok = 0;
for (const t of TARGETS) {
  if (ONLY && !ONLY.includes(t.sku)) continue;
  const t0 = Date.now();
  const res = await generateBrandSlide(t.name, `catalog/${t.sku}-brand`, t.clean);
  const secs = ((Date.now() - t0) / 1000).toFixed(0);
  if ("url" in res) {
    ok++;
    const tier = res.paid ? "tier2 label-lift (AI)" : "tier1 logo / card";
    console.log(`✅ ${t.sku}  ${t.name.slice(0, 34).padEnd(34)} ${secs}s · ${tier}`);
    try {
      const buf = Buffer.from(await (await fetch(res.url)).arrayBuffer());
      fs.writeFileSync(path.join(OUT, `${t.sku}.png`), buf);
    } catch {}
  } else {
    console.log(`❌ ${t.sku}  ${t.name.slice(0, 34).padEnd(34)} ${secs}s · ${res.error}`);
  }
}
console.log(`\n${ok}/${ONLY ? ONLY.length : TARGETS.length} готови. PNG-та: ${OUT}`);
console.log(`(storage catalog/<sku>-brand.png презаписан; партидата НЕ е пипана)`);
