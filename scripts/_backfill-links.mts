/**
 * Backfill "linked products" across the existing catalog: for every product in a
 * multi-product brand, TOP UP its cross-sell block to 6 with same-brand siblings.
 *
 * Design (all points matter, learned the hard way on the live shop):
 *  - Group by CloudCart's own brand field (products.brand_name == the vendor),
 *    then KEEP only products whose NAME actually mentions that brand. Vendor is a
 *    supplier bucket: the "Jack Daniels" vendor also holds 4 Jim Beam + 1
 *    Rittenhouse (same importer), and grouping by vendor alone cross-linked them.
 *    The name-check (anchor on brand_name, longest-token prefix as a fallback,
 *    so short names like "J&B" still match) drops those outliers for free — no
 *    LLM, no per-product cost. Safe direction: when it can't confirm the brand it
 *    DROPS the product rather than risk a wrong link.
 *  - ONE-WAY links (two_way:0). A two-way top-up would add backlinks to already-
 *    curated siblings and push them past 6; one-way keeps every product capped at
 *    6 on its own page, and iterating every product still yields mutual coverage.
 *  - Reads current links first and only adds (6 - current) — never disturbs a
 *    product already at 6, and the POST appends + dedups (proven), so a re-run or
 *    an interrupted run is safe.
 *  - Comma-list brand_name values ("Baileys, Cadbury, …") are skipped: 47
 *    unrelated products that must never cross-link.
 *
 * Usage:
 *   npx tsx scripts/_backfill-links.mts dry                 # full report, NO writes
 *   npx tsx scripts/_backfill-links.mts dry "Jack Daniels"  # report one brand
 *   npx tsx scripts/_backfill-links.mts live "Jack Daniels" # write one brand
 *   npx tsx scripts/_backfill-links.mts live                # write everything
 *
 * The link-state read is cached to the scratchpad so the report and the live run
 * don't re-read all 2600 products. `live` re-reads each target right before
 * writing, so a stale cache can't cause a bad write.
 */
import fs from "node:fs";
import path from "node:path";

for (const line of fs.readFileSync(path.join(process.cwd(), ".env"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
}

const MODE = (process.argv[2] ?? "dry").toLowerCase();
const BRAND_FILTER = (process.argv[3] ?? "").trim().toLowerCase();
const LIVE = MODE === "live";
const CAP = 6;

const BASE = process.env.CLOUDCART_API_BASE!.replace(/\/+$/, "");
const KEY = process.env.CLOUDCART_API_KEY!;
const H = { "X-CloudCart-ApiKey": KEY, Accept: "application/vnd.api+json" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const OUT = ".out";
const CACHE = path.join(OUT, "link-state.json");
fs.mkdirSync(OUT, { recursive: true });

const { createClient } = await import("@supabase/supabase-js");
const { linkRelatedProducts } = await import("../src/lib/cloudcart");
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

type P = {
  id: number;
  name: string;
  brand: string; // CloudCart brand_name (== vendor)
  category: string | null;
  inStock: boolean;
  image: string | null;
  price: number | null;
};

// --- load the mirror -------------------------------------------------------
const rows: Array<Record<string, unknown>> = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await sb
    .from("products")
    .select("cloudcart_id, name, brand_name, category, availability, image, price")
    .not("cloudcart_id", "is", null)
    .not("brand_name", "is", null)
    .range(from, from + 999);
  if (error) throw error;
  rows.push(...(data ?? []));
  if (!data || data.length < 1000) break;
}

// --- free brand confirm: does this product's NAME mention its brand? --------
// Vendor grouping is ~98% right; this drops the supplier-bucket outliers (a Jim
// Beam filed under "Jack Daniels") using only data we already have.
const STOP = new Set([
  "the", "of", "de", "di", "el", "la", "and", "vino", "wine", "whisky", "whiskey",
  "vodka", "gin", "rum", "beer", "premium", "reserve", "single", "malt", "blend",
]);
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9а-я]/gi, "");
const brandTokens = (brand: string): string[] =>
  brand
    .toLowerCase()
    .split(/[^a-zа-я0-9]+/i)
    .filter((t) => t.length >= 3 && !STOP.has(t));

/** Keep p only if its name mentions the brand: the whole squashed brand string,
 *  or the brand's longest token by 5-char prefix (covers daniel/daniel's). */
const nameMentionsBrand = (name: string, brand: string): boolean => {
  const nn = squash(name);
  if (squash(brand).length >= 3 && nn.includes(squash(brand))) return true;
  const toks = brandTokens(brand);
  if (!toks.length) return false; // short/symbolic brand handled by the string test above
  const longest = toks.reduce((a, b) => (b.length > a.length ? b : a));
  return nn.includes(squash(longest).slice(0, 5));
};

// --- group by brand_name, then keep only confirmed products ----------------
const groups = new Map<string, P[]>();
let droppedOutliers = 0;
for (const r of rows) {
  const brand = String(r.brand_name ?? "");
  if (brand.includes(",")) continue; // comma-list junk (47 unrelated products)
  const name = String(r.name ?? "");
  if (!nameMentionsBrand(name, brand)) {
    droppedOutliers++;
    continue; // supplier-bucket outlier — drop rather than risk a wrong link
  }
  const key = brand.toLowerCase();
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key)!.push({
    id: Number(r.cloudcart_id),
    name,
    brand,
    category: (r.category as string | null) ?? null,
    inStock: /instock/i.test(String(r.availability ?? "")),
    image: (r.image as string | null) ?? null,
    price: (r.price as number | null) ?? null,
  });
}
// Keep only real brand groups, and honor the brand filter.
let multi = [...groups.entries()].filter(([, g]) => g.length >= 2);
if (BRAND_FILTER) {
  multi = multi.filter(([, g]) => g[0].brand.toLowerCase().includes(BRAND_FILTER));
}
multi.sort((a, b) => b[1].length - a[1].length);
console.log(`(dropped ${droppedOutliers} products whose name did not confirm their brand)`);

const inScopeIds = new Set<number>();
for (const [, g] of multi) for (const p of g) inScopeIds.add(p.id);
console.log(
  `${multi.length} brand groups · ${inScopeIds.size} products in scope${BRAND_FILTER ? ` (filter: "${BRAND_FILTER}")` : ""}`,
);

// --- current links: cached read -------------------------------------------
const cache: Record<string, number[]> = fs.existsSync(CACHE)
  ? JSON.parse(fs.readFileSync(CACHE, "utf8"))
  : {};

const readLinks = async (id: number): Promise<number[]> => {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(`${BASE}/products/${id}/relationships/linked-products?page[size]=100`, { headers: H });
    if (r.status === 429) {
      await sleep((Number(r.headers.get("retry-after") ?? "5") + 1) * 1000);
      continue;
    }
    if (!r.ok) return [];
    const j = (await r.json()) as { data?: Array<{ id?: string }> };
    return (j.data ?? []).map((d) => Number(d.id)).filter(Boolean);
  }
  return [];
};

// Read every in-scope product's links not already cached (small concurrency).
const toRead = [...inScopeIds].filter((id) => !(String(id) in cache));
if (toRead.length) {
  console.log(`reading current links for ${toRead.length} products…`);
  let done = 0;
  const POOL = 5;
  for (let i = 0; i < toRead.length; i += POOL) {
    const batch = toRead.slice(i, i + POOL);
    const res = await Promise.all(batch.map((id) => readLinks(id)));
    batch.forEach((id, k) => (cache[String(id)] = res[k]));
    done += batch.length;
    if (done % 100 < POOL) {
      fs.writeFileSync(CACHE, JSON.stringify(cache));
      process.stdout.write(`\r  ${done}/${toRead.length}`);
    }
    await sleep(120);
  }
  fs.writeFileSync(CACHE, JSON.stringify(cache));
  console.log(`\r  ${toRead.length}/${toRead.length} read, cached to ${CACHE}`);
}

// --- rank siblings the same way the app does (same-category, in-stock first) --
const planFor = (target: P, group: P[]): P[] => {
  const current = new Set(cache[String(target.id)] ?? []);
  if (current.size >= CAP) return [];
  const need = CAP - current.size;
  const cands = group.filter((s) => s.id !== target.id && !current.has(s.id));
  cands.sort(
    (a, b) =>
      (a.category === target.category ? 0 : 1) - (b.category === target.category ? 0 : 1) ||
      (a.inStock ? 0 : 1) - (b.inStock ? 0 : 1) ||
      a.name.localeCompare(b.name),
  );
  return cands.slice(0, need);
};

// --- build the plan --------------------------------------------------------
type Row = { brand: string; total: number; touch: number; addLinks: number; already6: number };
const perBrand: Row[] = [];
const plan: Array<{ id: number; name: string; add: number[] }> = [];
let touchTotal = 0;
let addTotal = 0;
let already6 = 0;

for (const [, group] of multi) {
  let touch = 0;
  let add = 0;
  let full = 0;
  for (const p of group) {
    const cur = (cache[String(p.id)] ?? []).length;
    if (cur >= CAP) full++;
    const toAdd = planFor(p, group);
    if (toAdd.length) {
      touch++;
      add += toAdd.length;
      plan.push({ id: p.id, name: p.name, add: toAdd.map((s) => s.id) });
    }
  }
  already6 += full;
  touchTotal += touch;
  addTotal += add;
  perBrand.push({ brand: group[0].brand.slice(0, 28), total: group.length, touch, addLinks: add, already6: full });
}

perBrand.sort((a, b) => b.addLinks - a.addLinks);
console.log("\ntop brands by links to add:");
console.table(perBrand.slice(0, 25));
console.log(
  `\nPLAN: touch ${touchTotal} products, add ${addTotal} links across ${multi.length} brands. ` +
    `${already6} products already at ${CAP} (untouched).`,
);

// --- dry-run: write the report, stop --------------------------------------
if (!LIVE) {
  const report = { generatedFor: BRAND_FILTER || "ALL", touchTotal, addTotal, already6, perBrand, plan };
  fs.writeFileSync(path.join(OUT, "backfill-plan.json"), JSON.stringify(report, null, 2));
  console.log(`\nDRY RUN — no writes. Full plan → ${OUT}/backfill-plan.json`);
  console.log(`Review, then: npx tsx scripts/_backfill-links.mts live ${BRAND_FILTER ? `"${BRAND_FILTER}"` : '"<brand>"'}`);
  process.exit(0);
}

// --- live: top up each product, re-reading right before the write ---------
console.log(`\nLIVE — writing ${plan.length} products…`);
let wrote = 0;
let failed = 0;
for (const item of plan) {
  const fresh = new Set(await readLinks(item.id)); // authoritative, avoids stale cache
  const add = item.add.filter((id) => !fresh.has(id)).slice(0, CAP - fresh.size);
  if (!add.length) {
    cache[String(item.id)] = [...fresh];
    continue;
  }
  const res = await linkRelatedProducts(item.id, add, { twoWay: false }).catch((e: Error) => ({
    status: 0,
    body: e.message,
  }));
  if (res.status >= 200 && res.status < 300) {
    wrote++;
    cache[String(item.id)] = [...fresh, ...add];
  } else {
    failed++;
    console.log(`  ❌ ${item.id} ${item.name.slice(0, 40)} → ${res.status} ${JSON.stringify(res.body).slice(0, 80)}`);
  }
  if (wrote % 25 === 0) fs.writeFileSync(CACHE, JSON.stringify(cache));
  await sleep(150);
}
fs.writeFileSync(CACHE, JSON.stringify(cache));
console.log(`\nDONE — ${wrote} products topped up, ${failed} failed.`);
