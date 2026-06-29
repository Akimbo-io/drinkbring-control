/**
 * One-shot: re-file wine products that were created in the generic
 * "Алкохолни напитки" (502) bucket (before the wine-aware category fix shipped)
 * into their precise category, using the SAME logic as the importer.
 *
 * It re-parses the original offer sheet for ground truth (type + country ->
 * category), matches the live CloudCart products by name, and PATCHes only the
 * ones whose current category is wrong.
 *
 * IMPORTANT: run this from a branch that HAS the wine logic — `feat/wine-offer-import`
 * now, or `main` after the PR merges — because it imports the new parser +
 * resolver. On old code every wine would resolve back to 502.
 *
 * Safety: DRY-RUN by default (prints what it would change, touches nothing).
 *   npx tsx scripts/_recategorize-wines.mts                    # preview
 *   npx tsx scripts/_recategorize-wines.mts --apply --limit 1  # PATCH one (test)
 *   npx tsx scripts/_recategorize-wines.mts --apply            # PATCH all
 *   npx tsx scripts/_recategorize-wines.mts --file "C:/path/to/Оферта Вино.xlsx"
 */
import { readFileSync } from "fs";
import { parseSheetBuffer } from "../src/lib/sheet-parser";
import { resolveCategoryId } from "../src/lib/category-map";

// ---- args ----
const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const LIMIT = args.includes("--limit") ? Number(args[args.indexOf("--limit") + 1]) : Infinity;
const FILE = args.includes("--file")
  ? args[args.indexOf("--file") + 1]
  : "C:/Users/babas/Downloads/Оферта Вино.xlsx";

// ---- env (.env at repo root) ----
const env: Record<string, string> = {};
for (const line of readFileSync(".env", "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "").trim();
}
const BASE = env.CLOUDCART_API_BASE?.replace(/\/+$/, "");
const KEY = env.CLOUDCART_API_KEY;
if (!BASE || !KEY) {
  console.error("Missing CLOUDCART_API_BASE / CLOUDCART_API_KEY in .env");
  process.exit(1);
}
const headers = {
  "X-CloudCart-ApiKey": KEY,
  Accept: "application/vnd.api+json",
  "Content-Type": "application/vnd.api+json",
};

const CAT: Record<number, string> = {
  502: "Алкохолни напитки (generic)", 264: "Вино", 265: "Червено вино", 267: "Френско червено",
  274: "Италианско червено", 275: "Испанско червено", 276: "Бяло вино", 277: "Френско бяло",
  278: "Италианско бяло", 279: "Испанско бяло", 280: "Розе вино", 283: "Шампанско",
  286: "Просеко", 288: "Спуманте", 291: "Фризанте", 293: "Десертно", 452: "Оранжево",
};
const catName = (id: number | null) => (id == null ? "—" : (CAT[id] ?? `#${id}`));

// Match key: drop the volume suffix the parser appends to duplicate names
// ("… (1,5 л)") so it lines up with the raw names CloudCart already stored,
// lowercase, collapse whitespace. A real trailing paren like "(в дървена кутия)"
// is left intact (it isn't volume-shaped) and is stripped on neither side.
const norm = (name: string) =>
  name.replace(/\s*\([0-9][^()]*л\)\s*$/i, "").replace(/\s+/g, " ").trim().toLowerCase();

// ---- 1. sheet -> correct category per normalized name ----
const { rows } = parseSheetBuffer(readFileSync(FILE));
const wantCat = new Map<string, number>();
for (const r of rows) {
  const key = norm(r.name);
  const id = resolveCategoryId(r.category, r.country);
  const prev = wantCat.get(key);
  if (prev != null && prev !== id) {
    console.warn(`⚠ name "${key}" maps to two categories (${prev} & ${id}); keeping ${id}`);
  }
  wantCat.set(key, id);
}
console.log(`Sheet: ${rows.length} wines, ${wantCat.size} distinct names → categories.`);

// ---- 2. scan CloudCart, collect products needing a re-file ----
type Hit = { id: string; name: string; current: number | null; want: number };
const toFix: Hit[] = [];
let page = 1;
let scanned = 0;
for (;;) {
  const url = `${BASE}/products?page%5Bsize%5D=100&page%5Bnumber%5D=${page}&include=category`;
  const res = await fetch(url, { headers });
  if (res.status === 429) {
    const wait = Number(res.headers.get("retry-after") ?? "30");
    await new Promise((r) => setTimeout(r, (wait + 1) * 1000));
    continue;
  }
  if (!res.ok) {
    console.error(`list products HTTP ${res.status} on page ${page}`);
    break;
  }
  const data = (await res.json()) as {
    data?: Array<{ id: string; attributes?: { name?: string }; relationships?: { category?: { data?: { id?: string } } } }>;
    meta?: { page?: { "last-page"?: number } };
  };
  for (const p of data.data ?? []) {
    scanned++;
    const want = wantCat.get(norm(p.attributes?.name ?? ""));
    if (want == null) continue; // not one of this sheet's wines
    const current = p.relationships?.category?.data?.id ? Number(p.relationships.category.data.id) : null;
    if (current === want) continue; // already correct
    toFix.push({ id: String(p.id), name: p.attributes?.name ?? "", current, want });
  }
  const last = data.meta?.page?.["last-page"] ?? 1;
  if (page >= last) break;
  page++;
}

console.log(`Scanned ${scanned} CloudCart products. ${toFix.length} match this sheet and need a re-file:\n`);
for (const h of toFix) console.log(`  #${h.id}  ${catName(h.current)} → ${catName(h.want)}   ${h.name}`);
if (toFix.length === 0) process.exit(0);

if (!APPLY) {
  console.log(`\nDRY-RUN — nothing changed. Re-run with --apply (add --limit 1 to test one first).`);
  process.exit(0);
}

// ---- 3. apply ----
let done = 0, failed = 0, n = 0;
for (const h of toFix) {
  if (n++ >= LIMIT) break;
  const body = JSON.stringify({
    data: { type: "products", id: h.id, relationships: { category: { data: { type: "categories", id: String(h.want) } } } },
  });
  const res = await fetch(`${BASE}/products/${h.id}`, { method: "PATCH", headers, body });
  if (res.ok) {
    done++;
    console.log(`  ✅ #${h.id} → ${catName(h.want)}`);
  } else {
    failed++;
    console.log(`  ❌ #${h.id} HTTP ${res.status} ${(await res.text()).slice(0, 140)}`);
  }
  await new Promise((r) => setTimeout(r, 350)); // gentle on the rate limit
}
console.log(`\nDone. ${done} re-filed, ${failed} failed${LIMIT !== Infinity ? ` (capped at ${LIMIT})` : ""}.`);
