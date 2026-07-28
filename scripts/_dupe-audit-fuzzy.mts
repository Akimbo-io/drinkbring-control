/**
 * Fuzzy near-duplicate pass for the shop-wide catalog audit — the missing third
 * signal alongside exact-name and shared-code (_dupe-audit.mts). Catches the
 * "same product listed twice under a differently-spelled name" class that exact
 * matching misses (the Ardbeg case: Cyrillic vs Latin), using the same
 * battle-tested fuzzy matcher the sheet dedup uses (brand/volume/colour aware).
 *
 * Separate script + separate output files so it never clobbers the other audit.
 *   npx tsx scripts/_dupe-audit-fuzzy.mts [outDir] [threshold]
 */
import fs from "node:fs";
import path from "node:path";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const BASE = (process.env.CLOUDCART_API_BASE || "").replace(/\/+$/, "");
const KEY = process.env.CLOUDCART_API_KEY || "";
if (!BASE || !KEY) { console.error("Missing CLOUDCART_API_BASE / CLOUDCART_API_KEY"); process.exit(1); }
// @ts-ignore  .mjs, allowJs
const { buildIndex, findMatches } = await import("../src/lib/scrape/matcher.mjs");

const headers = { "X-CloudCart-ApiKey": KEY, Accept: "application/vnd.api+json" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function getJSON(url: string): Promise<any> {
  for (let a = 1; a <= 4; a++) { const r = await fetch(url, { headers }); if (r.status === 429) { await sleep(2000 * a); continue; } if (!r.ok) throw new Error(`CloudCart ${r.status}`); return r.json(); }
  throw new Error("too many 429s");
}
async function pageAll(endpoint: string, tag: string): Promise<any[]> {
  const out: any[] = [];
  for (let page = 1; page <= 120; page++) {
    const j = await getJSON(`${BASE}/${endpoint}?page%5Bsize%5D=100&page%5Bnumber%5D=${page}`);
    out.push(...j.data);
    const last = j.meta?.page?.["last-page"] ?? 1;
    process.stdout.write(`\r${tag}: ${page}/${last} (${out.length})   `);
    if (page >= last || j.data.length === 0) break; await sleep(120);
  }
  process.stdout.write("\n"); return out;
}

const norm = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
function nameVolMl(name: string): number | null {
  let m = name.match(/(\d+(?:[.,]\d+)?)\s*ml\b/i); if (m) return Math.round(parseFloat(m[1].replace(",", ".")));
  m = name.match(/(\d+(?:[.,]\d+)?)\s*cl\b/i); if (m) return Math.round(parseFloat(m[1].replace(",", ".")) * 10);
  m = name.match(/(\d+(?:[.,]\d+)?)\s*(?:l|л)(?![\p{L}])/iu); if (m) { const n = parseFloat(m[1].replace(",", ".")); return n < 10 ? Math.round(n * 1000) : Math.round(n); }
  m = name.match(/\b(\d(?:[.,]\d+)?)\s*\/\s*\d/); if (m) { const n = parseFloat(m[1].replace(",", ".")); if (n > 0 && n < 10) return Math.round(n * 1000); }
  return null;
}

const THRESH = Number(process.argv[3] ?? "0.72");
const rawProds = await pageAll("products", "products");
const rawVars = await pageAll("variants", "variants");
const products = rawProds.filter((p) => !p.attributes.deleted_at).map((p) => ({
  id: Number(p.id), name: p.attributes.name ?? "", handle: p.attributes.url_handle ?? "",
  price: p.attributes.price_from ?? null,
  status: p.attributes.active === "no" ? "неактивен" : p.attributes.draft === "yes" ? "чернова" : p.attributes.is_hidden ? "скрит" : "активен",
})).filter((p) => p.name.trim());
const byId = new Map(products.map((p) => [p.id, p]));
const skuByProd = new Map<number, string[]>();
for (const v of rawVars) { const pid = v.attributes.item_id != null ? Number(v.attributes.item_id) : null; const sku = (v.attributes.sku ?? "").toString().trim(); if (pid != null && sku) (skuByProd.get(pid) ?? skuByProd.set(pid, []).get(pid)!).push(sku); }
const skuOf = (pid: number) => (skuByProd.get(pid) ?? []).join(", ") || "—";

console.log(`\nfuzzy self-match over ${products.length} products @ threshold ${THRESH}...`);
const idxProducts = products.map((p) => ({ id: p.id, name: p.name, price: p.price, url: p.handle }));
const index = buildIndex(idxProducts);

// Guards that keep the pass PRECISE — a fuzzy name hit alone conflates siblings
// (Chivas 12/15/18, wine Blanc/Rosé/Rouge, chocolate 37g/100g). Only treat two
// products as the SAME product when their distinguishing attributes also agree.
const QUAL = /(blanc|rouge|rosé|rosato|rosado|tinto|blanco|\bred\b|\bwhite\b|\bbrut\b|\bdry\b|dolce|demi|\bsec\b|reserva|crianza|chardonnay|merlot|sauvignon|cabernet|\bblack\b|\bgold\b|silver|platinum|premium|signature|imperial|\bextra\b|double|single|\bdark\b|spiced|honey|apple|citron|mango|\blime\b|orange|grapefruit|\bpink\b|\bblue\b|\bgreen\b|napa|smoketrails|uigeadail|corryvreckan|beastie|reserve|\bvs\b|vsop|\bxo\b|anejo|reposado|\bnas\b|\brose\b|prosecco|просеко|\bgin\b|\brum\b|vodka|whisky|whiskey|cognac|brandy|tequila|mezcal|\bджин\b|\bром\b|водка|уиски|коняк|бренди|текила|ракия|узо|not gin|not rum|not vodka)/gi;
const quals = (n: string) => new Set((norm(n).match(QUAL) ?? []).map((s) => s.trim()));
// Distinguishing small numbers = age/count (3..25), not volume/abv/grams.
const ages = (n: string) => {
  const out = new Set<string>();
  for (const m of n.matchAll(/(?<![.\d])(\d{1,2})(?!\s*(?:мл|ml|л|l|cl|%|гр|g|\d))/gi)) { const v = Number(m[1]); if (v >= 3 && v <= 25) out.add(String(v)); }
  return out;
};
const setDiffers = (a: Set<string>, b: Set<string>) => { for (const x of a) if (!b.has(x)) return true; for (const x of b) if (!a.has(x)) return true; return false; };
// Any size token: ml/cl/l volume, grams (food), a proof number, or a bare
// plausible pack size. Two products with DIFFERENT sizes are siblings, not dups.
const sizeKey = (name: string): string => {
  let m = name.match(/(\d+(?:[.,]\d+)?)\s*(?:гр|грама|g)(?![\p{L}])/iu); if (m) return `g${Math.round(parseFloat(m[1].replace(",", ".")))}`;
  m = name.match(/(\d{1,3})\s*proof\b/i); if (m) return `pf${m[1]}`;
  const ml = nameVolMl(name); if (ml != null) return `ml${ml}`;
  m = name.match(/\b(50|90|100|110|120|125|135|160|187|200|240|250|320|330|350|375|500|700|750|1000|1500)\b/); if (m) return `n${m[1]}`;
  return "";
};
const sameProduct = (a: typeof products[number], b: typeof products[number]) => {
  const sa = sizeKey(a.name), sb = sizeKey(b.name);
  if (sa && sb && sa !== sb) return false;                       // different size / proof / pack
  if (setDiffers(ages(a.name), ages(b.name))) return false;      // different age/count
  if (setDiffers(quals(a.name), quals(b.name))) return false;    // different colour/edition
  return true;
};

const parent = new Map<number, number>(products.map((p) => [p.id, p.id]));
const find = (x: number): number => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x)!)!); x = parent.get(x)!; } return x; };
const union = (a: number, b: number) => { parent.set(find(a), find(b)); };
let pairCount = 0;
for (const p of products) {
  const matches = findMatches(p.name, nameVolMl(p.name), idxProducts, index, { threshold: THRESH }) as Array<{ productId: number; confidence: number }>;
  for (const m of matches) {
    if (m.productId === p.id) continue;
    const other = byId.get(m.productId); if (!other) continue;
    if (norm(other.name) === norm(p.name)) continue; // exact-name → other report
    if (!sameProduct(p, other)) continue;            // guards: must be the SAME product
    union(p.id, m.productId); pairCount++;
  }
}
const groups = new Map<number, typeof products>();
for (const p of products) { const r = find(p.id); (groups.get(r) ?? groups.set(r, []).get(r)!).push(p); }
const near = [...groups.values()].filter((g) => g.length > 1).sort((a, b) => b.length - a.length);

const L: string[] = [];
L.push(`# Каталог DrinkBring — близки дубликати (размито съвпадение)`);
L.push(``);
L.push(`Продукти: **${products.length}**. Групи близки имена (различно изписване, напр. кирилица/латиница): **${near.length}**.`);
L.push(`_Праг ${THRESH}. За преглед — не всяко съвпадение е дубликат (възможни са различни възраст/издание)._`);
for (const g of near) {
  L.push(``); L.push(`### ${g.length} продукта`);
  L.push(`| ID | Име | Код | Цена | Статус | Линк |`); L.push(`|---|---|---|---|---|---|`);
  for (const p of g) L.push(`| ${p.id} | ${p.name} | ${skuOf(p.id)} | ${p.price ?? "—"} | ${p.status} | https://drinkbring.com/product/${p.handle} |`);
}
const outDir = process.argv[2] || ".out";
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "catalog-duplicates-fuzzy.md"), L.join("\n"));
fs.writeFileSync(path.join(outDir, "catalog-duplicates-fuzzy.json"), JSON.stringify(near, null, 2));
console.log(`\n=== ${near.length} fuzzy near-duplicate groups (${pairCount} raw pairs) ===`);
for (const g of near.slice(0, 15)) console.log(`  · ` + g.map((p) => `${p.id}:${p.name.slice(0, 40)}`).join("  ||  "));
console.log(`\nreport → ${path.join(outDir, "catalog-duplicates-fuzzy.md")}`);
