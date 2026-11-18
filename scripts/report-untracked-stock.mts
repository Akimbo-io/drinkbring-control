/**
 * READ-ONLY report: which live CloudCart products have stock tracking OFF
 * (`tracking: "no"`, i.e. „Проследяване на количеството" unticked), so they stay
 * buyable at any quantity. Writes one CSV row per such product.
 *
 * Context: until 28 Oct 2026 the dashboard created products with tracking off
 * by default. This report lists them so a human can decide on a separate,
 * explicitly approved fix run. This script NEVER writes to the shop: every
 * request below is a GET, enforced in `get()`.
 *
 *   npx tsx scripts/report-untracked-stock.mts [--out <file.csv>] [--env <.env file>] [--since 2026-06-01]
 *
 * Env: CLOUDCART_API_BASE (…/api/v2) or CLOUDCART_DOMAIN (https://shop), plus
 * CLOUDCART_API_KEY. Read from process env, else from the --env file
 * (default .env.local, then .env, in the current folder).
 * Pacing: ≤ ~85 requests/min (CloudCart allows 100), page size 100.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function loadEnv(file: string): void {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, "$2");
  }
}

const envFile = arg("env");
if (envFile) loadEnv(envFile);
else for (const f of [".env.local", ".env"]) loadEnv(path.join(process.cwd(), f));

function apiBase(): string {
  const explicit = process.env.CLOUDCART_API_BASE?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const domain = process.env.CLOUDCART_DOMAIN?.trim().replace(/\/+$/, "");
  if (!domain) return "";
  const withScheme = /^https?:\/\//i.test(domain) ? domain : `https://${domain}`;
  return /\/api\/v2$/.test(withScheme) ? withScheme : `${withScheme}/api/v2`;
}

const BASE = apiBase();
const KEY = process.env.CLOUDCART_API_KEY ?? "";
if (!BASE || !KEY) {
  console.error("Missing CLOUDCART_API_BASE/CLOUDCART_DOMAIN or CLOUDCART_API_KEY");
  process.exit(1);
}
const OUT = arg("out") ?? path.join(os.tmpdir(), "untracked-stock.csv");
const SINCE = arg("since") ?? "2026-06-01";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const MIN_SPACING_MS = 700; // ≈ 85 req/min, under CloudCart's 100/min
let lastAt = 0;
let requests = 0;

type Resource = { id: string; type: string; attributes?: Record<string, unknown> };
type ListResponse = { data: Resource[]; meta?: { page?: { "last-page"?: number; total?: number } } };

/** The ONLY network call in this script. GET, always. */
async function get(url: string): Promise<ListResponse> {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const wait = lastAt + MIN_SPACING_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastAt = Date.now();
    requests++;
    const res = await fetch(url, {
      method: "GET",
      headers: { "X-CloudCart-ApiKey": KEY, Accept: "application/vnd.api+json" },
    });
    const remaining = Number(res.headers.get("x-ratelimit-remaining"));
    const reset = Number(res.headers.get("x-ratelimit-reset"));
    if (res.status === 429) {
      await sleep((Number(res.headers.get("retry-after") ?? "30") + 1) * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`CloudCart ${res.status} on GET ${url.replace(BASE, "")}`);
    if (Number.isFinite(remaining) && remaining <= 5 && Number.isFinite(reset)) {
      await sleep(Math.max(0, reset * 1000 - Date.now()) + 200);
    }
    return (await res.json()) as ListResponse;
  }
  throw new Error("CloudCart: too many 429s");
}

async function pageAll(endpoint: string, label: string): Promise<Resource[]> {
  const out: Resource[] = [];
  for (let page = 1; page <= 200; page++) {
    const sep = endpoint.includes("?") ? "&" : "?";
    const j = await get(`${BASE}/${endpoint}${sep}page%5Bsize%5D=100&page%5Bnumber%5D=${page}`);
    out.push(...j.data);
    const last = j.meta?.page?.["last-page"] ?? 1;
    process.stdout.write(`\r${label}: page ${page}/${last} (${out.length})   `);
    if (page >= last || j.data.length === 0) break;
  }
  process.stdout.write("\n");
  return out;
}

const str = (v: unknown) => (v == null ? "" : String(v));
const csv = (v: unknown) => {
  const s = str(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const products = await pageAll("products", "products");
const variants = await pageAll("variants", "variants");

const variantsByProduct = new Map<string, Resource[]>();
for (const v of variants) {
  const pid = str(v.attributes?.item_id);
  if (!pid) continue;
  const list = variantsByProduct.get(pid) ?? [];
  list.push(v);
  variantsByProduct.set(pid, list);
}

const live = products.filter((p) => !p.attributes?.deleted_at);
const untracked = live.filter((p) => str(p.attributes?.tracking) === "no");

const header = [
  "id",
  "name",
  "active",
  "draft",
  "date_added",
  "date_modified",
  "since_cutoff",
  "variant_count",
  "variant_quantity",
  "sku",
];
const rows = untracked
  .sort((a, b) => Number(b.id) - Number(a.id))
  .map((p) => {
    const a = p.attributes ?? {};
    const vs = variantsByProduct.get(p.id) ?? [];
    const added = str(a.date_added);
    return [
      p.id,
      a.name,
      a.active,
      a.draft,
      added,
      a.date_modified,
      added && added.slice(0, 10) >= SINCE ? "yes" : "no",
      vs.length,
      vs.map((v) => str(v.attributes?.quantity)).join("|"),
      vs.map((v) => str(v.attributes?.sku)).join("|"),
    ]
      .map(csv)
      .join(",");
  });
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, [header.join(","), ...rows].join("\n") + "\n", "utf8");

const isLiveOnSite = (p: Resource) =>
  str(p.attributes?.active) === "yes" && str(p.attributes?.draft) === "no";
const sinceCutoff = (p: Resource) => str(p.attributes?.date_added).slice(0, 10) >= SINCE;
const before = untracked.filter((p) => !sinceCutoff(p));
const dates = untracked.map((p) => str(p.attributes?.date_added).slice(0, 10)).filter(Boolean).sort();

console.log(`\nGET requests: ${requests} (no writes)`);
console.log(`products in shop (not deleted): ${live.length}`);
console.log(`tracking = no: ${untracked.length}`);
console.log(`  of which active + not draft (sellable on the site): ${untracked.filter(isLiveOnSite).length}`);
console.log(`  created on/after ${SINCE} (likely by the dashboard): ${untracked.filter(sinceCutoff).length}`);
console.log(`    of which active + not draft: ${untracked.filter((p) => sinceCutoff(p) && isLiveOnSite(p)).length}`);
console.log(`  created before ${SINCE}: ${before.length}`);
console.log(`  date_added range: ${dates[0] ?? "-"} .. ${dates[dates.length - 1] ?? "-"}`);
const qtyZero = untracked.filter((p) =>
  (variantsByProduct.get(p.id) ?? []).every((v) => Number(v.attributes?.quantity ?? 0) <= 0),
);
console.log(`  with variant quantity 0 / none (would show out of stock once tracked): ${qtyZero.length}`);
// Context: the tracking split across the whole shop and among recent products.
const split = (list: Resource[]) => {
  const m = new Map<string, number>();
  for (const p of list) {
    const k = str(p.attributes?.tracking) || "(missing)";
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m].map(([k, n]) => `${k}=${n}`).join(", ");
};
console.log(`tracking split, whole shop: ${split(live)}`);
console.log(`tracking split, created on/after ${SINCE} (${live.filter(sinceCutoff).length}): ${split(live.filter(sinceCutoff))}`);
console.log(`CSV: ${OUT}`);
