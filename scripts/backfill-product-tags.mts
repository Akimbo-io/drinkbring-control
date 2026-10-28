/**
 * Backfill search tags on EVERY existing CloudCart product (Frina, 11 Sep:
 * "tags on all products so the site search finds them precisely").
 *
 * DRY-RUN BY DEFAULT: prints and saves what each product WOULD get. Writes
 * nothing unless --apply is passed.
 *
 *   # preview from the live shop (read-only API + public product pages)
 *   npx tsx --env-file=.env scripts/backfill-product-tags.mts
 *   npx tsx --env-file=.env scripts/backfill-product-tags.mts --limit 50
 *
 *   # preview offline from the cached scrape (no API key needed)
 *   npx tsx scripts/backfill-product-tags.mts --from-file data/products.jsonl
 *   npx tsx scripts/backfill-product-tags.mts --from-file data/products.jsonl --storefront --limit 10
 *
 *   # LIVE write (needs CLOUDCART_PUSH_ENABLED=true, as every other shop write)
 *   CLOUDCART_PUSH_ENABLED=true npx tsx --env-file=.env scripts/backfill-product-tags.mts --apply
 *
 * Flags:
 *   --from-file <path>  read products from a .json/.jsonl export instead of the API (preview only)
 *   --limit <n>         only the first n products
 *   --storefront        in dry-run, also read current tags from the public product page
 *                       (always on for --apply when the API doesn't expose tags)
 *   --out <dir>         where to save the preview (default .out/product-tags)
 *   --all               also process OLD products (outside the recent-product window)
 *   --months <n>        window length (12-36; default PRODUCT_WINDOW_MONTHS env, else 24.
 *                       The dashboard's own setting lives in Настройки → Ботове)
 *   --apply             write merged tags to CloudCart
 *   --verify <n>        with --apply: read back the first n writes and ABORT if the
 *                       tags didn't stick (default 3). The API tag field is not in
 *                       CloudCart's public docs, so the first writes prove it.
 *
 * Safety:
 *   - Recent products only (client rule 2026-10-28): by default a product is
 *     skipped unless it was changed in CloudCart within the window or has stock
 *     (src/lib/product-window.ts). One read-only variants sweep supplies stock.
 *     Pass --all to include old products.
 *   - Existing (manual) tags are never removed: we send existing + new, merged.
 *   - A product whose current tags can't be read (API doesn't expose them AND the
 *     storefront page is unreadable, e.g. hidden/draft) is SKIPPED, not written.
 *   - Products that would gain nothing are not touched.
 *   - All API calls go through src/lib/cloudcart.ts (shared rate-limit gate +
 *     429 retry), so a full run paces itself under the shop's per-minute limit.
 *   - Resumable: every applied product id is appended to <out>/applied.txt and
 *     skipped on the next run.
 */
import fs from "node:fs";
import path from "node:path";
import {
  listProducts,
  indexIncluded,
  readTagsFromResource,
  fetchStorefrontTags,
  getExistingProductTags,
  getVariantIndexBySku,
  patchProductTags,
  type CcProductAttrs,
  type CcResource,
} from "../src/lib/cloudcart";
import { generateProductTags, mergeTags } from "../src/lib/product-tags";
import { clampWindowMonths, isRecentProduct, productWindowMonths } from "../src/lib/product-window";

// --- args --------------------------------------------------------------------
const argv = process.argv.slice(2);
const flag = (n: string) => argv.includes(n);
const opt = (n: string) => {
  const i = argv.indexOf(n);
  return i >= 0 ? argv[i + 1] : undefined;
};
const APPLY = flag("--apply");
const FROM_FILE = opt("--from-file");
const LIMIT = Number(opt("--limit") ?? "0") || Infinity;
const STOREFRONT = flag("--storefront") || APPLY;
const OUT = path.resolve(opt("--out") ?? ".out/product-tags");
const VERIFY = Math.max(0, Number(opt("--verify") ?? "3") || 0);
const ALL = flag("--all");
const MONTHS = clampWindowMonths(opt("--months")) ?? productWindowMonths();

if (APPLY && FROM_FILE) {
  console.error("--apply only works against the live API (it needs real CloudCart product ids). Drop --from-file.");
  process.exit(1);
}
if (APPLY && process.env.CLOUDCART_PUSH_ENABLED !== "true") {
  console.error("Refusing to write: CLOUDCART_PUSH_ENABLED is not \"true\". Dry-run needs no flag.");
  process.exit(1);
}
fs.mkdirSync(OUT, { recursive: true });

// --- product source ----------------------------------------------------------
type Item = {
  id: string | null; // CloudCart product id (null for file rows without one)
  handle: string | null;
  name: string;
  category: string | null;
  brand: string | null;
  existing: string[] | null; // null = unknown
  existingSource: "api" | "storefront" | "unknown";
};

function handleFromUrl(url: string | null | undefined): string | null {
  const m = (url ?? "").match(/\/product\/([^/?#]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

async function* fromFile(file: string): AsyncGenerator<Item> {
  const raw = fs.readFileSync(file, "utf8").trim();
  const rows: Array<Record<string, unknown>> = raw.startsWith("[")
    ? JSON.parse(raw)
    : raw.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  for (const r of rows) {
    yield {
      id: r.cloudcart_id != null ? String(r.cloudcart_id) : null,
      handle: handleFromUrl(r.url as string),
      name: String(r.name ?? ""),
      category: (r.category as string) ?? null,
      brand: (r.brand_name as string) ?? null,
      existing: null,
      existingSource: "unknown",
    };
  }
}

/** product id → summed variant stock (read-only sweep), for the recent window.
 *  On failure returns null: the window then judges on the dates alone. */
async function loadStockByProduct(): Promise<Map<number, number> | null> {
  try {
    const { bySku } = await getVariantIndexBySku();
    const out = new Map<number, number>();
    for (const v of bySku.values()) {
      if (v.productId == null) continue;
      out.set(v.productId, (out.get(v.productId) ?? 0) + (v.quantity ?? 0));
    }
    return out;
  } catch (e) {
    console.error(`stock read failed (${(e as Error).message}); judging recency on dates only`);
    return null;
  }
}

let skippedOld = 0;

async function* fromApi(): AsyncGenerator<Item> {
  const stock = ALL ? null : await loadStockByProduct();
  for (let page = 1; page <= 100; page++) {
    const res = await listProducts({ page, pageSize: 100 });
    const ix = indexIncluded(res.included);
    for (const p of res.data as CcResource<CcProductAttrs>[]) {
      const a = p.attributes;
      if (a.deleted_at) continue;
      if (
        !ALL &&
        !isRecentProduct(
          {
            date_modified: a.date_modified,
            date_added: a.date_added,
            stock_qty: stock?.get(Number(p.id)) ?? null,
          },
          { months: MONTHS },
        )
      ) {
        skippedOld++;
        continue;
      }
      const catId = p.relationships?.category?.data?.id ?? null;
      const venId = p.relationships?.vendor?.data?.id ?? null;
      const apiTags = readTagsFromResource(p);
      yield {
        id: String(p.id),
        handle: a.url_handle ?? null,
        name: a.name,
        category: catId ? (ix.categories.get(catId) ?? null) : null,
        brand: venId ? (ix.vendors.get(venId) ?? null) : null,
        existing: apiTags,
        existingSource: apiTags ? "api" : "unknown",
      };
    }
    const last = res.meta?.page?.["last-page"] ?? 1;
    process.stderr.write(`  page ${page}/${last}\n`);
    if (page >= last || res.data.length === 0) break;
  }
}

// --- run ---------------------------------------------------------------------
const appliedFile = path.join(OUT, "applied.txt");
const alreadyApplied = new Set(
  fs.existsSync(appliedFile) ? fs.readFileSync(appliedFile, "utf8").split(/\s+/).filter(Boolean) : [],
);

type Row = {
  id: string | null;
  name: string;
  category: string | null;
  brand: string | null;
  existing: string[] | null;
  existingSource: string;
  generated: string[];
  added: string[];
  final: string[];
  status: string;
};
const out: Row[] = [];
let verified = 0;
let n = 0;

console.log(
  `${APPLY ? "APPLY (live writes)" : "DRY RUN (no writes)"} · source: ${FROM_FILE ?? "CloudCart API"}` +
    (FROM_FILE ? "" : ALL ? " · ALL products (--all)" : ` · recent products only (${MONTHS} months or in stock)`),
);

const source = FROM_FILE ? fromFile(FROM_FILE) : fromApi();
for await (const it of source) {
  if (n >= LIMIT) break;
  n++;

  if (it.existing == null && STOREFRONT && it.handle) {
    const shop = await fetchStorefrontTags(it.handle);
    if (shop) {
      it.existing = shop;
      it.existingSource = "storefront";
    }
  }

  const generated = generateProductTags({ name: it.name, category: it.category, brand: it.brand });
  const { tags: final, added } = mergeTags(it.existing ?? [], generated);
  const row: Row = {
    id: it.id,
    name: it.name,
    category: it.category,
    brand: it.brand,
    existing: it.existing,
    existingSource: it.existingSource,
    generated,
    added,
    final,
    status: "preview",
  };

  if (APPLY) {
    if (!it.id) row.status = "skip: no product id";
    else if (alreadyApplied.has(it.id)) row.status = "skip: already applied";
    else if (it.existing == null) row.status = "skip: current tags unreadable";
    else if (added.length === 0) row.status = "skip: nothing to add";
    else {
      const res = await patchProductTags(it.id, final).catch((e: Error) => ({ status: 0, body: e.message }));
      if (res.status >= 200 && res.status < 300) {
        row.status = "applied";
        fs.appendFileSync(appliedFile, `${it.id}\n`);
        if (verified < VERIFY) {
          // Prove the write landed before doing 3,000 more of them.
          const back = await getExistingProductTags(it.id, it.handle);
          const have = new Set((back?.tags ?? []).map((t) => t.toLowerCase()));
          const missing = final.filter((t) => !have.has(t.toLowerCase()));
          if (!back || missing.length > 0) {
            console.error(
              `\nVERIFY FAILED on product ${it.id} (${it.name}): ${back ? `missing ${missing.join(", ")}` : "could not read tags back"}.\n` +
                `CloudCart probably stores product tags under a different field. Stopping; check TAGS_ATTRIBUTE in src/lib/cloudcart.ts.`,
            );
            console.error("PATCH response:", JSON.stringify(res.body).slice(0, 400));
            out.push(row);
            break;
          }
          verified++;
          console.log(`  verified ${verified}/${VERIFY}: #${it.id} now has ${back.tags.length} tags (${back.source})`);
        }
      } else {
        row.status = `error: HTTP ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`;
      }
    }
  }
  out.push(row);
  if (n % 100 === 0) process.stderr.write(`  ${n} products…\n`);
}

// --- report ------------------------------------------------------------------
if (skippedOld > 0) {
  console.log(`skipped ${skippedOld} old products (outside the ${MONTHS}-month window, no stock); --all includes them`);
}
const csvCell = (s: string) => `"${s.replace(/"/g, '""')}"`;
const csv = [
  ["id", "name", "category", "brand", "existing_source", "existing", "added", "final", "status"].join(","),
  ...out.map((r) =>
    [
      r.id ?? "",
      r.name,
      r.category ?? "",
      r.brand ?? "",
      r.existingSource,
      (r.existing ?? []).join(" | "),
      r.added.join(" | "),
      r.final.join(" | "),
      r.status,
    ]
      .map(String)
      .map(csvCell)
      .join(","),
  ),
].join("\n");
fs.writeFileSync(path.join(OUT, "preview.json"), JSON.stringify(out, null, 2));
fs.writeFileSync(path.join(OUT, "preview.csv"), "﻿" + csv); // BOM so Excel reads Cyrillic

for (const r of out.slice(0, 15)) {
  console.log(`\n#${r.id ?? "-"}  ${r.name}`);
  console.log(`   category: ${r.category ?? "-"} · brand: ${r.brand ?? "-"}`);
  if (r.existing) console.log(`   existing (${r.existingSource}): ${r.existing.join(" · ") || "(none)"}`);
  console.log(`   + add: ${r.added.join(" · ") || "(nothing)"}`);
  if (APPLY) console.log(`   status: ${r.status}`);
}

const count = (pred: (r: Row) => boolean) => out.filter(pred).length;
const avg = out.length ? out.reduce((s, r) => s + r.generated.length, 0) / out.length : 0;
console.log(
  `\n${out.length} products · avg ${avg.toFixed(1)} generated tags · ` +
    `${count((r) => r.existing != null && r.existing.length > 0)} already had tags · ` +
    `${count((r) => r.existing == null)} with unknown current tags · ` +
    `${count((r) => r.added.length === 0)} gain nothing` +
    (APPLY
      ? ` · applied ${count((r) => r.status === "applied")} · skipped ${count((r) => r.status.startsWith("skip"))} · errors ${count((r) => r.status.startsWith("error"))}`
      : ""),
);
console.log(`saved ${path.relative(process.cwd(), path.join(OUT, "preview.csv"))} and preview.json`);
