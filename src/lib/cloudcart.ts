/**
 * CloudCart REST client (JSON:API v2).
 *
 * Reference: docs/cloudcart.md
 *   - Base URL is the shop's own storefront domain (e.g. https://drinkbring.com/api/v2).
 *   - Auth header is X-CloudCart-ApiKey.
 *
 * The dashboard talks to CloudCart through this module ONLY — no inlined
 * fetch() in routes. Phase 1 uses just `ping()` and `listProducts()`.
 */
import { serviceKey } from "@/lib/service-keys";

const DEFAULT_PAGE_SIZE = 100; // CloudCart caps page.size at 100 (HTTP 400 above)

// --- Rate-limit-aware throttling ----------------------------------------------
//
// CloudCart returns these on every response:
//   X-Ratelimit-Limit:     100  (default; up to 800 via shop admin panel)
//   X-Ratelimit-Remaining: 39
//   X-Ratelimit-Reset:     1780143020   (unix seconds when window resets)
//
// Strategy: keep a module-level "next allowed time" gate that every request
// awaits. After each response, look at Remaining + Reset:
//   - Remaining > SAFETY_BUFFER:  pace at (60s / limit) so we never burst.
//   - Remaining <= SAFETY_BUFFER: wait until Reset, regardless.
// All callers share the same gate via a chained Promise — so 50 concurrent
// fetch() calls naturally line up at 1 / (limit/60s) without us writing a
// real semaphore.

type RateLimitInfo = {
  limit: number;
  remaining: number;
  resetEpochMs: number;
  updatedAt: number;
};

let rateLimit: RateLimitInfo | null = null;
let waitChain: Promise<void> = Promise.resolve();
const SAFETY_BUFFER = 5; // when remaining hits this many, pause until reset

export function getRateLimitInfo(): RateLimitInfo | null {
  return rateLimit;
}

function parseHeaders(h: Headers): void {
  const limit = Number(h.get("x-ratelimit-limit"));
  const remaining = Number(h.get("x-ratelimit-remaining"));
  const reset = Number(h.get("x-ratelimit-reset"));
  if (!Number.isFinite(limit) || !Number.isFinite(remaining)) return;
  rateLimit = {
    limit,
    remaining,
    resetEpochMs: Number.isFinite(reset) ? reset * 1000 : Date.now() + 60_000,
    updatedAt: Date.now(),
  };
}

/** Sleep that survives the JS event-loop boundary cleanly. */
function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, Math.max(0, ms)));
}

/**
 * Block until it's safe to send the next request. Updates the chain so the
 * next caller in line waits for THIS caller's wait to finish before computing
 * their own.
 */
async function awaitSlot(): Promise<void> {
  const myWait = waitChain.then(async () => {
    if (!rateLimit) return; // first request — no info yet, just go
    const now = Date.now();
    if (rateLimit.remaining <= SAFETY_BUFFER && rateLimit.resetEpochMs > now) {
      await sleep(rateLimit.resetEpochMs - now + 50);
      return;
    }
    // Baseline pacing — keep at most `limit` per minute.
    const minSpacingMs = 60_000 / Math.max(1, rateLimit.limit);
    const sinceLast = now - rateLimit.updatedAt;
    if (sinceLast < minSpacingMs) await sleep(minSpacingMs - sinceLast);
  });
  waitChain = myWait;
  await myWait;
}

type Env = {
  base: string;
  key: string;
};

async function env(): Promise<Env> {
  const base = process.env.CLOUDCART_API_BASE;
  const key = await serviceKey("cloudcart");
  if (!base) throw new Error("CLOUDCART_API_BASE is not set");
  if (!key) throw new Error("CLOUDCART_API_KEY is not set");
  return { base: base.replace(/\/+$/, ""), key };
}

function authHeaders(key: string): HeadersInit {
  return {
    "X-CloudCart-ApiKey": key,
    Accept: "application/vnd.api+json",
    "Content-Type": "application/vnd.api+json",
  };
}

/** JSON:API resource shape (the bits we use). */
export type CcResource<Attrs = Record<string, unknown>> = {
  type: string;
  id: string;
  attributes: Attrs;
  relationships?: Record<
    string,
    { data: { type: string; id: string } | null }
  >;
};

export type CcProductAttrs = {
  name: string;
  url_handle: string;
  description: string | null;
  short_description: string | null;
  seo_title: string | null;
  category_id: number | null;
  vendor_id: number | null;
  image_id: number | null;
  price_from: number | null;        // in euro cents (3170 = 31.70 EUR)
  price_to: number | null;
  active: "yes" | "no";
  is_hidden: 0 | 1;
  draft: "yes" | "no";
  tracking: "yes" | "no";
  date_added: string;
  date_modified: string;
  deleted_at: string | null;
};

export type CcCategoryAttrs = { name: string };
export type CcVendorAttrs = { name: string };
export type CcImageAttrs = { src: string };

export type CcVariantAttrs = {
  sku: string | null;
  price: number | null;     // in euro cents (3200 = 32.00 EUR)
  quantity: number | null;
  barcode: string | null;
  /** Parent product id. CloudCart leaves the JSON:API `relationships` object
   *  empty on variants, but this attribute carries the product id, so it's the
   *  only reliable variant→product link (verified live 2026-07-24). */
  item_id: number | null;
};

export type CcListResponse<Attrs> = {
  data: CcResource<Attrs>[];
  included?: CcResource[];
  meta?: {
    page?: {
      "current-page": number;
      "per-page": number;
      total: number;
      "last-page": number;
    };
  };
  links?: { next?: string };
};

async function fetchJSON<T>(url: string, key: string): Promise<T> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    await awaitSlot();
    const res = await fetch(url, { headers: authHeaders(key) });
    parseHeaders(res.headers);

    if (res.status === 429) {
      // The token bucket above shouldn't let us get here, but if e.g. another
      // client is also using this key, fall back to Retry-After.
      const wait = Number(res.headers.get("retry-after") ?? "60");
      if (attempt < 3) {
        await sleep((wait + 1) * 1000);
        continue;
      }
      throw new Error(`CloudCart 429 (retry after ${wait}s)`);
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`CloudCart ${res.status}: ${body.slice(0, 200)}`);
    }
    return (await res.json()) as T;
  }
  throw new Error("CloudCart: too many 429 retries");
}

/** Cheap connectivity check — 1-row product list. */
export async function ping(): Promise<{
  ok: boolean;
  total?: number;
  error?: string;
}> {
  try {
    const e = await env();
    const data = await fetchJSON<CcListResponse<CcProductAttrs>>(
      `${e.base}/products?page%5Bsize%5D=1`,
      e.key,
    );
    return { ok: true, total: data.meta?.page?.total };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/** One page of products with image, category, vendor sideloaded. */
export async function listProducts(opts: {
  page?: number;
  pageSize?: number;
}): Promise<CcListResponse<CcProductAttrs>> {
  const e = await env();
  const page = opts.page ?? 1;
  const size = opts.pageSize ?? DEFAULT_PAGE_SIZE;
  const url =
    `${e.base}/products` +
    `?page%5Bsize%5D=${size}&page%5Bnumber%5D=${page}` +
    `&include=image,category,vendor`;
  return fetchJSON<CcListResponse<CcProductAttrs>>(url, e.key);
}

export type CcCategory = { id: number; name: string; parentId: number | null };

/**
 * The full category tree (id, name, parent), flattened. Used to populate the
 * category picker on the sheet-review page — CloudCart requires a category on
 * product create, so the reviewer needs the real list to choose from. ~115
 * categories today, so a couple of 100-row pages.
 */
export async function listCategories(): Promise<CcCategory[]> {
  const e = await env();
  const out: CcCategory[] = [];
  for (let page = 1; page <= 6; page++) {
    const data = await fetchJSON<CcListResponse<{ name: string; parent_id: number | null }>>(
      `${e.base}/categories?page%5Bsize%5D=100&page%5Bnumber%5D=${page}`,
      e.key,
    );
    for (const c of data.data) {
      out.push({
        id: Number(c.id),
        name: c.attributes?.name ?? `#${c.id}`,
        parentId: c.attributes?.parent_id ?? null,
      });
    }
    const last = data.meta?.page?.["last-page"] ?? 1;
    if (page >= last) break;
  }
  return out;
}

/** Single product by id, with relationships sideloaded. Used by the webhook. */
export async function getProduct(id: string | number): Promise<{
  data: CcResource<CcProductAttrs>;
  included?: CcResource[];
}> {
  const e = await env();
  const url =
    `${e.base}/products/${id}` + `?include=image,category,vendor`;
  return fetchJSON(url, e.key);
}

/**
 * Single product WITH its variants sideloaded. CloudCart is variant-based:
 * price + stock live on the variant, so price corrections PATCH the variant,
 * never the product. DrinkBring products carry exactly one variant each.
 */
export async function getProductWithVariant(id: string | number): Promise<{
  product: CcResource<CcProductAttrs>;
  variants: CcResource<CcVariantAttrs>[];
}> {
  const e = await env();
  const res = await fetchJSON<{
    data: CcResource<CcProductAttrs>;
    included?: CcResource[];
  }>(`${e.base}/products/${id}?include=variant`, e.key);
  const variants = (res.included ?? []).filter(
    (r): r is CcResource<CcVariantAttrs> => r.type === "variants",
  );
  return { product: res.data, variants };
}

/**
 * The next free product code (КОД / variant SKU), continuing the store's own
 * numbering. DrinkBring's codes come from Frina's Microinvest nomenclature —
 * one global ascending integer sequence typed into each variant's `sku`
 * (verified live 2026-07-06: the newest variants run 24261, 24262 … 24270,
 * +1 per variant). Offer sheets carry no codes, so the upload prefills the
 * review's КОД column by continuing that sequence.
 *
 * Reads the newest 100 variants (codes ascend with creation time, so the max
 * lives there) and returns max+1. Best-effort: null on any failure — the
 * reviewer can always type a code by hand.
 */
export async function getNextFreeSku(): Promise<number | null> {
  try {
    const e = await env();
    const res = await fetchJSON<CcListResponse<{ sku?: string | null }>>(
      `${e.base}/variants?page%5Bsize%5D=100&sort=-id`,
      e.key,
    );
    let max = 0;
    for (const v of res.data) {
      const sku = v.attributes?.sku;
      if (sku && /^\d+$/.test(sku)) max = Math.max(max, Number(sku));
    }
    return max > 0 ? max + 1 : null;
  } catch {
    return null;
  }
}

/** One live product as the duplicate check needs it. */
export type LiveProductName = {
  id: number;
  name: string;
  /** Lowest variant price in EUR, null if unset. */
  price: number | null;
  /** Storefront link built from the url handle. */
  url: string | null;
  /** CloudCart last-change dates, for the recent-product window label. */
  date_modified?: string | null;
  date_added?: string | null;
};

/**
 * Every promo price set in the shop plus the campaigns they belong to.
 * Read-only. Throws when a page is missing, so a partial list is never taken
 * for the whole one (the caller clears promos that are not in it).
 */
export async function listProductDiscounts(): Promise<{
  entries: CcProductDiscount[];
  campaigns: CcDiscountCampaign[];
}> {
  const e = await env();
  const pages = async <T>(path: string): Promise<CcResource<T>[]> => {
    const out: CcResource<T>[] = [];
    let total = 0;
    for (let page = 1; page <= 80; page++) {
      const data = await fetchJSON<CcListResponse<T>>(
        `${e.base}/${path}?page%5Bsize%5D=100&page%5Bnumber%5D=${page}`,
        e.key,
      );
      out.push(...data.data);
      total = data.meta?.page?.total ?? out.length;
      const last = data.meta?.page?.["last-page"] ?? 1;
      if (page >= last || data.data.length === 0) break;
    }
    if (out.length < total) throw new Error(`CloudCart ${path}: got ${out.length} of ${total} rows`);
    return out;
  };
  const entries = await pages<CcProductDiscount>("product-to-discount");
  const campaigns = await pages<Omit<CcDiscountCampaign, "id">>("discounts");
  return {
    entries: entries.map((r) => r.attributes),
    campaigns: campaigns.map((r) => ({ ...r.attributes, id: Number(r.id) })),
  };
}

/**
 * Every live product's id + name (+ price, link), for the catalog duplicate
 * check. ~3000 products in 100-row pages through the rate-limited fetcher, no
 * sideloads. Read-only; touches nothing. Soft-deleted products are skipped.
 */
export async function listProductNames(): Promise<LiveProductName[]> {
  const e = await env();
  const shop = e.base.replace(/\/api\/v2$/, "");
  const out: LiveProductName[] = [];
  for (let page = 1; page <= 80; page++) {
    const data = await fetchJSON<CcListResponse<CcProductAttrs>>(
      `${e.base}/products?page%5Bsize%5D=100&page%5Bnumber%5D=${page}`,
      e.key,
    );
    for (const p of data.data) {
      const a = p.attributes;
      if (!a?.name || a.deleted_at) continue;
      out.push({
        id: Number(p.id),
        name: a.name,
        price: a.price_from != null ? a.price_from / 100 : null,
        url: a.url_handle ? `${shop}/product/${a.url_handle}` : null,
        date_modified: a.date_modified ?? null,
        date_added: a.date_added ?? null,
      });
    }
    const last = data.meta?.page?.["last-page"] ?? 1;
    if (page >= last || data.data.length === 0) break;
  }
  return out;
}

/** One live variant, keyed by its SKU (= Frina's Microinvest КОД). */
export type LiveVariant = {
  sku: string;
  /** Selling price in euro cents (3170 = 31.70 EUR), null if unset. */
  priceCents: number | null;
  /** Current stock count. <= 0 means the storefront shows it out of stock
   *  for products that track stock (the default for dashboard-created ones). */
  quantity: number | null;
  /** Parent CloudCart product id (from the variant's `item_id`). */
  productId: number | null;
};

/**
 * Every live variant indexed by SKU, for the sheet-reconcile report. Pulls all
 * ~3080 variants in 100-row pages (CloudCart caps page size at 100) through the
 * rate-limited fetcher. Read-only; touches nothing.
 *
 * `dupeSkus` holds any SKU that appears on more than one variant — the mirror's
 * own notes warn a handful of codes are reused, so the reconcile flags a match
 * against a duplicated code rather than trusting the first one silently.
 */
export async function getVariantIndexBySku(): Promise<{
  bySku: Map<string, LiveVariant>;
  dupeSkus: Set<string>;
}> {
  const e = await env();
  const bySku = new Map<string, LiveVariant>();
  const dupeSkus = new Set<string>();
  // Hard page ceiling as a runaway guard (3080 / 100 ≈ 31 pages today).
  for (let page = 1; page <= 80; page++) {
    const data = await fetchJSON<CcListResponse<CcVariantAttrs>>(
      `${e.base}/variants?page%5Bsize%5D=100&page%5Bnumber%5D=${page}`,
      e.key,
    );
    for (const v of data.data) {
      const sku = (v.attributes?.sku ?? "").toString().trim();
      if (!sku) continue;
      if (bySku.has(sku)) {
        dupeSkus.add(sku);
        continue; // keep the first seen; the dupe is flagged, not overwritten
      }
      bySku.set(sku, {
        sku,
        priceCents: v.attributes?.price ?? null,
        quantity: v.attributes?.quantity ?? null,
        productId: v.attributes?.item_id != null ? Number(v.attributes.item_id) : null,
      });
    }
    const last = data.meta?.page?.["last-page"] ?? 1;
    if (page >= last || data.data.length === 0) break;
  }
  return { bySku, dupeSkus };
}

/** A live product's name and CloudCart dates, for the „За редакция“ window rule. */
export type LiveProductMeta = {
  name: string;
  dateAdded: string | null;
  dateModified: string | null;
};

/** Everything the „За редакция“ list needs from the live shop in one pass. */
export type LiveCatalogSnapshot = {
  /** Variants by SKU (first seen wins; reused codes go to `dupeSkus`). */
  bySku: Map<string, LiveVariant>;
  dupeSkus: Set<string>;
  /** The first variant of each product (also SKU-less ones), for rows matched
   *  to a shop product by name rather than by Код. */
  byProductId: Map<number, LiveVariant>;
  /** How many variants each product has (a multi-variant product can't be
   *  compared by name safely). */
  variantCount: Map<number, number>;
  /** Non-deleted products: name + dates. */
  products: Map<number, LiveProductMeta>;
};

/**
 * One read-only pass over every live variant (~31 pages) and every product
 * (~31 pages) through the rate-limited fetcher. About a minute at 100 req/min.
 * GET only; touches nothing.
 */
export async function getLiveCatalogSnapshot(): Promise<LiveCatalogSnapshot> {
  const e = await env();
  const bySku = new Map<string, LiveVariant>();
  const dupeSkus = new Set<string>();
  const byProductId = new Map<number, LiveVariant>();
  const variantCount = new Map<number, number>();
  for (let page = 1; page <= 80; page++) {
    const data = await fetchJSON<CcListResponse<CcVariantAttrs>>(
      `${e.base}/variants?page%5Bsize%5D=100&page%5Bnumber%5D=${page}`,
      e.key,
    );
    for (const v of data.data) {
      const sku = (v.attributes?.sku ?? "").toString().trim();
      const productId = v.attributes?.item_id != null ? Number(v.attributes.item_id) : null;
      const lv: LiveVariant = {
        sku,
        priceCents: v.attributes?.price ?? null,
        quantity: v.attributes?.quantity ?? null,
        productId,
      };
      if (productId != null) {
        variantCount.set(productId, (variantCount.get(productId) ?? 0) + 1);
        if (!byProductId.has(productId)) byProductId.set(productId, lv);
      }
      if (!sku) continue;
      if (bySku.has(sku)) {
        dupeSkus.add(sku);
        continue;
      }
      bySku.set(sku, lv);
    }
    const last = data.meta?.page?.["last-page"] ?? 1;
    if (page >= last || data.data.length === 0) break;
  }

  const products = new Map<number, LiveProductMeta>();
  for (let page = 1; page <= 80; page++) {
    const data = await fetchJSON<CcListResponse<CcProductAttrs>>(
      `${e.base}/products?page%5Bsize%5D=100&page%5Bnumber%5D=${page}`,
      e.key,
    );
    for (const p of data.data) {
      const a = p.attributes;
      if (!a || a.deleted_at) continue;
      products.set(Number(p.id), {
        name: a.name ?? "",
        dateAdded: a.date_added || null,
        dateModified: a.date_modified || null,
      });
    }
    const last = data.meta?.page?.["last-page"] ?? 1;
    if (page >= last || data.data.length === 0) break;
  }
  return { bySku, dupeSkus, byProductId, variantCount, products };
}

/** One variant found by its exact SKU, with the parent product id. */
export type VariantBySku = {
  variantId: string;
  productId: number | null;
  priceCents: number | null;
  quantity: number | null;
};

/**
 * Fresh lookup of every variant carrying an exact SKU (= Frina's Код), for the
 * update-in-place path. Returns ALL matches, not the first — a handful of codes
 * are reused across products (the mirror's own warning), and the caller must
 * refuse to auto-update an ambiguous code rather than guess which product it
 * meant. Read of the live shop at the moment of the write, so the price/product
 * it patches is current, not the minutes-old snapshot from upload time.
 */
export async function findVariantsBySku(sku: string): Promise<VariantBySku[]> {
  const code = sku.trim();
  if (!code) return [];
  const e = await env();
  const res = await fetchJSON<CcListResponse<CcVariantAttrs>>(
    `${e.base}/variants?filter%5Bsku%5D=${encodeURIComponent(code)}&page%5Bsize%5D=10`,
    e.key,
  );
  return res.data
    .filter((v) => (v.attributes?.sku ?? "").toString().trim() === code)
    .map((v) => ({
      variantId: String(v.id),
      productId: v.attributes?.item_id != null ? Number(v.attributes.item_id) : null,
      priceCents: v.attributes?.price ?? null,
      quantity: v.attributes?.quantity ?? null,
    }));
}

/**
 * PATCH one variant's price (in stotinki). Only ever called from the price
 * approval modal and the update-in-place path — same posture as
 * patchProductDescription: never bulk, one variant per call.
 */
export async function patchVariantPrice(
  variantId: string | number,
  priceCents: number,
): Promise<{ status: number; body: unknown }> {
  if (!Number.isInteger(priceCents) || priceCents <= 0) {
    throw new Error(`invalid price in stotinki: ${priceCents}`);
  }
  return patchVariant(variantId, { price: priceCents });
}
/**
 * PATCH one variant's stock count. Only called from the update-in-place path
 * (a reviewed sheet row whose Код is already in the shop), one variant per
 * call, never bulk. Without it a row whose only change was „Количество" came
 * back „обновен" while the shop kept the old number (Iva, Sep-Oct 2026:
 * Au Vodka stayed at 0). Whether the storefront SHOWS the count is the
 * product's `tracking` flag, not this.
* `PATCH /variants/{id}` with `quantity` answered 200 when probed 2026-09-26.
 */
export async function patchVariantQuantity(
  variantId: string | number,
  quantity: number,
): Promise<{ status: number; body: unknown }> {
  if (!Number.isInteger(quantity) || quantity < 0) {
    throw new Error(`invalid stock quantity: ${quantity}`);
  }
  return patchVariant(variantId, { quantity });
}

async function patchVariant(
  variantId: string | number,
  attributes: Record<string, number>,
): Promise<{ status: number; body: unknown }> {
  const e = await env();
  for (let attempt = 1; attempt <= 3; attempt++) {
    await awaitSlot();
    const res = await fetch(`${e.base}/variants/${variantId}`, {
      method: "PATCH",
      headers: authHeaders(e.key),
      body: JSON.stringify({
        data: {
          type: "variants",
          id: String(variantId),
          attributes,
        },
      }),
    });
    parseHeaders(res.headers);
    if (res.status === 429 && attempt < 3) {
      const wait = Number(res.headers.get("retry-after") ?? "30");
      await sleep((wait + 1) * 1000);
      continue;
    }
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  }
  throw new Error("CloudCart variant PATCH: exhausted 429 retries");
}

/** Minimal HTML-escape for plain text we wrap in tags ourselves. */
function escapeHtmlText(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * The shop-wide subheading markup: every live product stores it as a single
 * `<p>…</p>` paragraph, so ours match. Input is PLAIN TEXT (callers normalize
 * via normalizeSubheading) and gets escaped here.
 */
function toShortDescriptionHtml(subheading: string): string {
  return `<p>${escapeHtmlText(subheading)}</p>`;
}

/**
 * PATCH one product's copy fields. Only ever called from the approval modal /
 * selection bar commit path. Returns the CloudCart response on 200, or throws.
 *
 * Always sends `description`; optionally (opts) also:
 *   - name — the product TITLE. Changing it does NOT touch `url_handle`, so
 *     storefront links and SEO handles stay stable; only the displayed title
 *     changes. Used to lead the title with its category word („Водка 2nite …“).
 *   - short_description — the storefront subheading, plain text in, wrapped
 *     as the shop-convention `<p>…</p>` here
 *   - seo_description — the ≤160-char meta (callers derive via
 *     toMetaDescription so pushes heal over-long legacy metas)
 *
 * The body is the JSON:API "update" shape:
 *   { data: { type, id, attributes: { description, … } } }
 */
export async function patchProductDescription(
  id: string | number,
  newDescription: string,
  opts?: { name?: string; shortDescription?: string; seoDescription?: string },
): Promise<{ status: number; body: unknown }> {
  const e = await env();
  const attributes: Record<string, string> = { description: newDescription };
  if (opts?.name) attributes.name = opts.name;
  if (opts?.shortDescription) {
    attributes.short_description = toShortDescriptionHtml(opts.shortDescription);
  }
  if (opts?.seoDescription) attributes.seo_description = opts.seoDescription;
  // Mirror fetchJSON's 429 retry — the token bucket should prevent it, but a
  // second client using the same key (CLI sync running concurrently) could
  // push us over.
  for (let attempt = 1; attempt <= 3; attempt++) {
    await awaitSlot();
    const res = await fetch(`${e.base}/products/${id}`, {
      method: "PATCH",
      headers: authHeaders(e.key),
      body: JSON.stringify({
        data: {
          type: "products",
          id: String(id),
          attributes,
        },
      }),
    });
    parseHeaders(res.headers);
    if (res.status === 429 && attempt < 3) {
      const wait = Number(res.headers.get("retry-after") ?? "30");
      await sleep((wait + 1) * 1000);
      continue;
    }
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  }
  throw new Error("CloudCart PATCH: exhausted 429 retries");
}

// --- Product tags (storefront search tags, /tags/<slug>) ----------------------
//
// UNVERIFIED API SHAPE. The public v2 docs (developers.cloudcart.com/2.0/products)
// list no tag field on products, yet the storefront renders product tags
// (`<div class="_tags">` → links to /tags/<slug>) and third-party CloudCart
// connectors send product tags as a `tags` string array. So:
//   - write: PATCH attributes.tags = string[] (the FULL merged list, so whether
//     CloudCart replaces or appends, no manual tag is lost)
//   - read: attributes.tags when the API returns it (array or comma string);
//     otherwise the public storefront page is the fallback source of truth.
// The backfill verifies the first write by reading it back and aborts if the
// tags did not stick. Change TAGS_ATTRIBUTE here if the live probe says otherwise.
const TAGS_ATTRIBUTE = "tags";

/** Tags from a product resource, or null when the API doesn't expose them (so
 *  "no tags" and "can't tell" are never confused). */
export function readTagsFromResource(p: { attributes?: unknown } | null | undefined): string[] | null {
  const raw = (p?.attributes as Record<string, unknown> | undefined)?.[TAGS_ATTRIBUTE];
  if (raw == null) return null;
  const list = Array.isArray(raw)
    ? raw.map((t) =>
        typeof t === "string"
          ? t
          : String((t as { name?: string; tag?: string })?.name ?? (t as { tag?: string })?.tag ?? ""),
      )
    : typeof raw === "string"
      ? raw.split(",")
      : [];
  return list.map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean);
}

/** Decode the few HTML entities CloudCart puts in tag link text. */
function decodeEntities(s: string): string {
  return s
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}

/**
 * Tags as the PUBLIC storefront shows them on the product page. Read-only, no
 * API key, so it also works while the API is blocked. Returns null when the
 * page can't be read (hidden/draft product, network error) — callers must treat
 * that as "unknown", never as "no tags".
 */
export async function fetchStorefrontTags(urlHandle: string): Promise<string[] | null> {
  if (!urlHandle) return null;
  try {
    const res = await fetch(`https://drinkbring.com/product/${encodeURIComponent(urlHandle)}`, {
      headers: { "User-Agent": "Mozilla/5.0 (drinkbring-dashboard tag backfill)" },
      redirect: "follow",
    });
    if (!res.ok) return null;
    const html = await res.text();
    // A product page always has the product-name markup; without it we got a
    // redirect to a listing or an error page, not "a product with no tags".
    if (!/class="_product-details-info"/.test(html)) return null;
    const at = html.indexOf('class="_tags"');
    if (at < 0) return [];
    const block = html.slice(at, at + 4000);
    const tags: string[] = [];
    for (const m of block.matchAll(/href="https?:\/\/[^"]*\/tags\/[^"]+"[^>]*>([\s\S]*?)<\/a>/g)) {
      const text = decodeEntities(m[1].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
      if (text) tags.push(text);
    }
    return tags;
  } catch {
    return null;
  }
}

/**
 * A product's current tags from the best available source: the API attribute
 * if exposed, else the storefront page. null = unknown (the caller must then
 * NOT write, or it could overwrite manual tags it couldn't see).
 */
export async function getExistingProductTags(
  productId: number | string,
  urlHandle?: string | null,
): Promise<{ tags: string[]; source: "api" | "storefront" } | null> {
  let handle = urlHandle ?? null;
  try {
    const { data } = await getProduct(productId);
    const fromApi = readTagsFromResource(data);
    if (fromApi) return { tags: fromApi, source: "api" };
    handle = handle ?? data.attributes?.url_handle ?? null;
  } catch {
    // fall through to the storefront
  }
  if (!handle) return null;
  const fromShop = await fetchStorefrontTags(handle);
  return fromShop ? { tags: fromShop, source: "storefront" } : null;
}

/**
 * PATCH a product's tags. Always send the COMPLETE list (existing + new): we
 * don't know yet whether CloudCart replaces or appends, and a full list is
 * correct either way. Same 429 retry posture as the other PATCHes.
 */
export async function patchProductTags(
  productId: number | string,
  tags: string[],
): Promise<{ status: number; body: unknown }> {
  const clean = [...new Set(tags.map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean))];
  if (clean.length === 0) return { status: 204, body: null };
  const e = await env();
  const payload = {
    data: { type: "products", id: String(productId), attributes: { [TAGS_ATTRIBUTE]: clean } },
  };
  for (let attempt = 1; attempt <= 3; attempt++) {
    await awaitSlot();
    const res = await fetch(`${e.base}/products/${productId}`, {
      method: "PATCH",
      headers: authHeaders(e.key),
      body: JSON.stringify(payload),
    });
    parseHeaders(res.headers);
    if (res.status === 429 && attempt < 3) {
      const wait = Number(res.headers.get("retry-after") ?? "30");
      await sleep((wait + 1) * 1000);
      continue;
    }
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  }
  throw new Error("CloudCart tags PATCH: exhausted 429 retries");
}

/**
 * Assign a product to a CloudCart vendor (= brand). Sent as a JSON:API
 * relationship PATCH on the product (the flat `vendor_id` attribute is
 * read-only), mirroring how categories are re-assigned. Products created by the
 * upload flow ship with no vendor; setting it groups them under their brand and
 * makes them findable as siblings on the NEXT upload.
 *
 * Best-effort: the caller treats a non-2xx as a non-fatal warn, never a failed
 * create.
 */
export async function setProductVendor(
  productId: number | string,
  vendorId: number | string,
): Promise<{ status: number; body: unknown }> {
  const e = await env();
  const payload = {
    data: {
      type: "products",
      id: String(productId),
      relationships: {
        vendor: { data: { type: "vendors", id: String(vendorId) } },
      },
    },
  };
  for (let attempt = 1; attempt <= 3; attempt++) {
    await awaitSlot();
    const res = await fetch(`${e.base}/products/${productId}`, {
      method: "PATCH",
      headers: authHeaders(e.key),
      body: JSON.stringify(payload),
    });
    parseHeaders(res.headers);
    if (res.status === 429 && attempt < 3) {
      const wait = Number(res.headers.get("retry-after") ?? "30");
      await sleep((wait + 1) * 1000);
      continue;
    }
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  }
  throw new Error("CloudCart set-vendor PATCH: exhausted 429 retries");
}

/**
 * Attach "linked products" — the storefront "you might also like" / cross-sell
 * block — to a product. CloudCart exposes this as a to-many relationship written
 * through its own endpoint (NOT a product PATCH):
 *
 *   POST /products/{id}/relationships/linked-products
 *   { "type": "linked-products",
 *     "data": [ { "type": "products", "id": "199416", "two_way": 1 } ] }
 *   → 204 No Content
 *
 * `two_way: 1` ALSO lists this product on each linked product's page (mutual),
 * matching the manual "two-way" toggle in the admin. Self-links and duplicates
 * are dropped.
 *
 * Best-effort: the caller treats a non-2xx as a non-fatal warn, never a failed
 * create. A 204 success has no body.
 */
export async function linkRelatedProducts(
  productId: number | string,
  relatedIds: Array<number | string>,
  opts?: { twoWay?: boolean },
): Promise<{ status: number; body: unknown }> {
  const e = await env();
  const self = String(productId);
  const ids = [...new Set(relatedIds.map((x) => String(x)).filter((x) => x && x !== self))];
  if (ids.length === 0) return { status: 204, body: null };

  const payload = {
    type: "linked-products",
    data: ids.map((id) => ({ type: "products", id, two_way: opts?.twoWay ? 1 : 0 })),
  };
  for (let attempt = 1; attempt <= 3; attempt++) {
    await awaitSlot();
    const res = await fetch(`${e.base}/products/${productId}/relationships/linked-products`, {
      method: "POST",
      headers: authHeaders(e.key),
      body: JSON.stringify(payload),
    });
    parseHeaders(res.headers);
    if (res.status === 429 && attempt < 3) {
      const wait = Number(res.headers.get("retry-after") ?? "30");
      await sleep((wait + 1) * 1000);
      continue;
    }
    // 204 has no body; anything else may carry a JSON:API error to surface.
    const body = res.status === 204 ? null : await res.json().catch(() => ({}));
    return { status: res.status, body };
  }
  throw new Error("CloudCart link-products POST: exhausted 429 retries");
}

// Simple Cyrillic → Latin transliteration for url_handle generation.
const CYR_MAP: Record<string, string> = {
  а:"a",б:"b",в:"v",г:"g",д:"d",е:"e",ж:"zh",з:"z",и:"i",й:"y",
  к:"k",л:"l",м:"m",н:"n",о:"o",п:"p",р:"r",с:"s",т:"t",у:"u",
  ф:"f",х:"h",ц:"ts",ч:"ch",ш:"sh",щ:"sht",ъ:"a",ь:"",ю:"yu",я:"ya",
};

function toUrlHandle(name: string): string {
  return (
    name
      .toLowerCase()
      .split("")
      .map((c) => CYR_MAP[c] ?? c)
      .join("")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 70) || "product"
  );
}

/** True if a 422 body is specifically a url_handle-uniqueness rejection
 *  ("The url handle has already been taken."), so we can retry with a suffix. */
function isHandleTaken(body: unknown): boolean {
  const errs =
    (body as { errors?: Array<{ detail?: string; source?: { pointer?: string } }> })?.errors ?? [];
  return errs.some(
    (e) =>
      /url_handle/.test(e.source?.pointer ?? "") ||
      /handle has already been taken/i.test(e.detail ?? ""),
  );
}

/**
 * A search-engine meta description: plain text, whitespace-collapsed, and capped
 * at 160 characters on a word boundary (Google truncates the SEO description
 * around 155–160). Derived from the product body copy so every uploaded product
 * ships a valid, short `<meta name="description">` instead of CloudCart
 * auto-generating an over-long one from the full 150–250-word description.
 */
// Re-exported so existing `@/lib/cloudcart` callers keep working; the body now
// lives in a tiny module the review panel can import without pulling this file
// (and its API credentials) into the browser bundle.
import { toMetaDescription } from "@/lib/seo-text";
import type { CcDiscountCampaign, CcProductDiscount } from "@/lib/promo-prices";
export { toMetaDescription };

export type CcProductCreateInput = {
  name: string;
  description?: string;
  /**
   * Storefront subheading (CloudCart `short_description`, shown right under
   * the product title). PLAIN TEXT — wrapped in the shop-convention `<p>…</p>`
   * on send.
   */
  shortDescription?: string;
  /**
   * SEO meta description. Optional: when omitted, createProduct derives a
   * ≤160-char one from `description` (falling back to `name`) so the product
   * never ships an over-long auto-generated meta.
   */
  seoDescription?: string;
  /**
   * REQUIRED. CloudCart rejects a product with no category (422
   * "The category field is required") and only accepts it as a JSON:API
   * relationship — the flat `category_id` attribute is read-only on create.
   */
  categoryId: number;
  /** Default: "yes" */
  active?: "yes" | "no";
  /** "yes" = hidden draft, "no" = live on the storefront. The catalog flow
   *  publishes live ("no"); left unset, CloudCart defaults to a draft. */
  draft?: "yes" | "no";
  /** Stock tracking („Проследяване на количеството"). "yes" = enforce variant
   *  stock (out of stock at 0); "no" = always available regardless of quantity.
   *  Left unset we send "yes" (DEFAULT_PRODUCT_TRACKING): CloudCart's own
   *  default is "no", which made every dashboard product infinitely buyable. */
  tracking?: "yes" | "no";
  /** Whether the product is shippable. Every product in the shop is "yes"; left
   *  unset, CloudCart defaults to "no", which leaves a physical bottle marked as
   *  not-shippable. The upload flow always sends "yes". */
  shipping?: "yes" | "no";
};

/** Stock tracking for every product the dashboard creates unless the caller
 *  explicitly opts out (client decision, 28 Oct 2026). */
export const DEFAULT_PRODUCT_TRACKING = "yes" as const;

/**
 * The product attributes createProduct sends (minus `url_handle`). Pure, no
 * network: exported so the defaults can be unit-tested.
 */
export function buildProductCreateAttrs(input: CcProductCreateInput): Record<string, unknown> {
  const attrs: Record<string, unknown> = {
    name: input.name,
    active: input.active ?? "yes",
    draft: input.draft ?? "yes",
    tracking: input.tracking ?? DEFAULT_PRODUCT_TRACKING,
  };
  if (input.description) attrs.description = input.description;
  if (input.shortDescription) {
    attrs.short_description = toShortDescriptionHtml(input.shortDescription);
  }
  if (input.shipping) attrs.shipping = input.shipping;
  // Always ship a short, valid SEO meta (≤160). Derived from the body copy when
  // not given explicitly, so CloudCart never auto-generates an over-long one.
  const metaSource = input.seoDescription ?? input.description ?? input.name;
  const meta = toMetaDescription(metaSource);
  if (meta) attrs.seo_description = meta;
  return attrs;
}

/**
 * Create a new product in CloudCart.
 *
 * Used by the sheet-upload pipeline: products arrive from XLS, get AI
 * descriptions, and land as drafts (draft="yes") so Valentin can add images
 * before publishing them live.
 *
 * NB: price is NOT set here — CloudCart treats `price_from` as read-only on the
 * product (price lives on a variant, `price_type: "variant"`). Call
 * createVariant() afterwards to attach the price + SKU. Category MUST be sent as
 * a relationship; see CcProductCreateInput.categoryId.
 *
 * Returns the new CloudCart product ID or null on failure.
 */
export async function createProduct(
  input: CcProductCreateInput,
  urlSeed: number,
): Promise<{ status: number; body: unknown; productId: number | null }> {
  const e = await env();
  const attrs = buildProductCreateAttrs(input);

  // One POST for a given handle, with 429 back-off retries.
  const postWithHandle = async (url_handle: string) => {
    const payload = {
      data: {
        type: "products",
        attributes: { ...attrs, url_handle },
        relationships: {
          category: { data: { type: "categories", id: String(input.categoryId) } },
        },
      },
    };
    for (let attempt = 1; attempt <= 3; attempt++) {
      await awaitSlot();
      const res = await fetch(`${e.base}/products`, {
        method: "POST",
        headers: authHeaders(e.key),
        body: JSON.stringify(payload),
      });
      parseHeaders(res.headers);
      if (res.status === 429 && attempt < 3) {
        const wait = Number(res.headers.get("retry-after") ?? "30");
        await sleep((wait + 1) * 1000);
        continue;
      }
      const body = (await res.json().catch(() => ({}))) as { data?: { id?: string } };
      const productId = body?.data?.id != null ? Number(body.data.id) : null;
      return { status: res.status, body, productId };
    }
    throw new Error("CloudCart products POST: exhausted 429 retries");
  };

  // Prefer a clean handle (…/collalto-violette-rose-extra-dry). On a genuine
  // name collision add -2, -3, …; last resort the unique seed keeps create
  // working. The seed no longer pollutes every URL — only the rare duplicate.
  const base = toUrlHandle(input.name);
  const candidates = [base, `${base}-2`, `${base}-3`, `${base}-4`, `${base}-5`, `${base}-${urlSeed}`];
  let last: { status: number; body: unknown; productId: number | null } = {
    status: 0,
    body: {},
    productId: null,
  };
  for (const handle of candidates) {
    last = await postWithHandle(handle);
    if (last.productId != null) return last; // created
    if (!(last.status === 422 && isHandleTaken(last.body))) return last; // a different error
  }
  return last; // exhausted (extremely unlikely — the seed handle is unique)
}

export type CcVariantCreateInput = {
  productId: number;
  /** Price in euro cents (1750 = 17.50 EUR). */
  price?: number;
  sku?: string | null;
  /** Showroom/stock quantity. Pass the real sheet value; unset = 0, which with
   *  stock tracking on (the default) shows the product as out of stock. */
  quantity?: number;
  /** Shipping weight in GRAMS. The shop sets one on every variant (a 700ml
   *  bottle is ~1000g) and shipping cost is weight-based, so a null weight leaves
   *  the courier price uncomputable. The upload flow estimates it from volume. */
  weight?: number | null;
};

/**
 * Create a variant under an existing product. This is where price and SKU
 * actually live in CloudCart — a freshly-created product has no variant and
 * therefore no price until one is attached. The parent must be sent as a
 * `product` relationship (the `item_id` attribute is read-only).
 *
 * Returns the new variant ID or null on failure.
 */
export async function createVariant(
  input: CcVariantCreateInput,
): Promise<{ status: number; body: unknown; variantId: number | null }> {
  const e = await env();
  const attrs: Record<string, unknown> = { quantity: input.quantity ?? 0 };
  if (input.price != null) attrs.price = input.price;
  if (input.sku) attrs.sku = input.sku;
  if (input.weight != null) attrs.weight = input.weight;

  const payload = {
    data: {
      type: "variants",
      attributes: attrs,
      relationships: {
        product: { data: { type: "products", id: String(input.productId) } },
      },
    },
  };

  for (let attempt = 1; attempt <= 3; attempt++) {
    await awaitSlot();
    const res = await fetch(`${e.base}/variants`, {
      method: "POST",
      headers: authHeaders(e.key),
      body: JSON.stringify(payload),
    });
    parseHeaders(res.headers);
    if (res.status === 429 && attempt < 3) {
      const wait = Number(res.headers.get("retry-after") ?? "30");
      await sleep((wait + 1) * 1000);
      continue;
    }
    const body = (await res.json().catch(() => ({}))) as { data?: { id?: string } };
    const variantId = body?.data?.id != null ? Number(body.data.id) : null;
    return { status: res.status, body, variantId };
  }
  throw new Error("CloudCart variants POST: exhausted 429 retries");
}

export type CcImageAttachResult = {
  /** How many of the requested URLs actually landed on the product. */
  attached: number;
  total: number;
  /** CloudCart id of the first image (the one that becomes the main photo). */
  mainImageId: number | null;
  /** Per-image failure messages (Bulgarian, for the reviewer). */
  errors: string[];
};

/**
 * Attach images to an existing product. CloudCart's `images` resource takes a
 * public `src` URL (NOT `image_url` like posts do — that field is rejected 422),
 * downloads it, re-hosts it on its own CDN, and links it via a `product`
 * relationship. The first image inserted (sort_order 1) automatically becomes
 * the product's main photo (`image_id`), so pass the clean studio shot first.
 *
 * Fail-soft per image: a bad URL or a 4xx on one picture is collected into
 * `errors` and the rest still attach — a missing thumbnail must never sink a
 * freshly-created product. Skips non-http(s) URLs (e.g. a data: fallback when
 * Storage was down) since CloudCart can only fetch a real URL.
 */
export async function attachProductImages(
  productId: number,
  imageUrls: string[],
): Promise<CcImageAttachResult> {
  const e = await env();
  const urls = imageUrls.filter((u) => typeof u === "string" && /^https?:\/\//i.test(u));
  const result: CcImageAttachResult = {
    attached: 0,
    total: urls.length,
    mainImageId: null,
    errors: [],
  };

  let sortOrder = 1;
  for (const src of urls) {
    const payload = {
      data: {
        type: "images",
        attributes: { src, sort_order: sortOrder },
        relationships: {
          product: { data: { type: "products", id: String(productId) } },
        },
      },
    };
    for (let attempt = 1; attempt <= 3; attempt++) {
      await awaitSlot();
      const res = await fetch(`${e.base}/images`, {
        method: "POST",
        headers: authHeaders(e.key),
        body: JSON.stringify(payload),
      });
      parseHeaders(res.headers);
      if (res.status === 429 && attempt < 3) {
        const wait = Number(res.headers.get("retry-after") ?? "30");
        await sleep((wait + 1) * 1000);
        continue;
      }
      const body = (await res.json().catch(() => ({}))) as {
        data?: { id?: string };
        errors?: Array<{ detail?: string; title?: string }>;
      };
      if (res.status >= 200 && res.status < 300 && body?.data?.id != null) {
        result.attached += 1;
        if (result.mainImageId == null) result.mainImageId = Number(body.data.id);
        sortOrder += 1;
      } else {
        const msg = body?.errors?.[0]?.detail || body?.errors?.[0]?.title || `HTTP ${res.status}`;
        result.errors.push(`изображение ${sortOrder}: ${msg}`);
      }
      break;
    }
  }
  return result;
}

/** Attributes accepted by CloudCart's blog-article resource (`/posts`). */
export type CcBlogPostAttrs = {
  blog_id: number;
  author_id: number;
  name: string;
  seo_title: string;
  seo_description: string;
  url_handle: string;
  content: string; // raw HTML body — JSON-LD <script> passes through
  active: "yes" | "no";
};

/**
 * Create one blog article (Marketing → Blog → Articles). Only ever called
 * from the /api/blog publish gate — never bulk, one article per call. The
 * caller decides `active`: "no" lands it as an inactive article a human
 * flips in CloudCart admin; "yes" goes straight onto /blog.
 *
 * CloudCart's /posts endpoint follows JSON:API strictly — blog and author must
 * be sent as `relationships`, not as flat `attributes` (the API returns 422 if
 * blog_id/author_id appear under attributes).
 */
export async function createBlogPost(
  attrs: CcBlogPostAttrs,
): Promise<{ status: number; body: unknown; postId: number | null }> {
  const e = await env();
  const { blog_id, author_id, ...rest } = attrs;
  const payload = {
    data: {
      type: "posts",
      attributes: rest,
      relationships: {
        blog: { data: { type: "blogs", id: String(blog_id) } },
        author: { data: { type: "authors", id: String(author_id) } },
      },
    },
  };
  for (let attempt = 1; attempt <= 3; attempt++) {
    await awaitSlot();
    const res = await fetch(`${e.base}/posts`, {
      method: "POST",
      headers: authHeaders(e.key),
      body: JSON.stringify(payload),
    });
    parseHeaders(res.headers);
    if (res.status === 429 && attempt < 3) {
      const wait = Number(res.headers.get("retry-after") ?? "30");
      await sleep((wait + 1) * 1000);
      continue;
    }
    const body = (await res.json().catch(() => ({}))) as { data?: { id?: string } };
    const postId = body?.data?.id != null ? Number(body.data.id) : null;
    return { status: res.status, body, postId };
  }
  throw new Error("CloudCart posts POST: exhausted 429 retries");
}

/** Fields of an existing article we may change after it went live. Never the
 *  url_handle (the live URL and its SEO must stay stable), never `active`. */
export type CcBlogPostUpdate = Partial<Pick<CcBlogPostAttrs, "name" | "seo_title" | "seo_description" | "content">> & {
  /** The listing thumbnail: CloudCart downloads this address and keeps its own copy. */
  image_url?: string;
};

/**
 * Update one already-published blog article in place — the „Обнови на сайта“
 * path from /api/blog/[id]/update. JSON:API PATCH on /posts/{id} with only the
 * changed attributes (same endpoint the publish step uses for the thumbnail).
 */
export async function updateBlogPost(
  postId: number,
  attrs: CcBlogPostUpdate,
): Promise<{ status: number; body: unknown }> {
  const e = await env();
  const payload = { data: { type: "posts", id: String(postId), attributes: attrs } };
  for (let attempt = 1; attempt <= 3; attempt++) {
    await awaitSlot();
    const res = await fetch(`${e.base}/posts/${postId}`, {
      method: "PATCH",
      headers: authHeaders(e.key),
      body: JSON.stringify(payload),
    });
    parseHeaders(res.headers);
    if (res.status === 429 && attempt < 3) {
      const wait = Number(res.headers.get("retry-after") ?? "30");
      await sleep((wait + 1) * 1000);
      continue;
    }
const body = (await res.json().catch(() => ({}))) as unknown;
    return { status: res.status, body };
  }
  throw new Error("CloudCart posts PATCH: exhausted 429 retries");
}

/** Delete a blog article by CloudCart post ID. Returns 204 on success. */
export async function deleteBlogPost(postId: number): Promise<{ status: number }> {
  const e = await env();
  for (let attempt = 1; attempt <= 3; attempt++) {
    await awaitSlot();
    const res = await fetch(`${e.base}/posts/${postId}`, {
      method: "DELETE",
      headers: authHeaders(e.key),
    });
    parseHeaders(res.headers);
    if (res.status === 429 && attempt < 3) {
      const wait = Number(res.headers.get("retry-after") ?? "30");
      await sleep((wait + 1) * 1000);
      continue;
    }
    return { status: res.status };
  }
  throw new Error("CloudCart posts DELETE: exhausted 429 retries");
}

/** Build maps from `included[]` so we can resolve category_id/vendor_id/image_id. */
export function indexIncluded(included: CcResource[] | undefined): {
  categories: Map<string, string>;
  vendors: Map<string, string>;
  images: Map<string, string>;
} {
  const categories = new Map<string, string>();
  const vendors = new Map<string, string>();
  const images = new Map<string, string>();
  for (const r of included ?? []) {
    if (r.type === "categories") {
      categories.set(r.id, (r.attributes as CcCategoryAttrs).name);
    } else if (r.type === "vendors") {
      vendors.set(r.id, (r.attributes as CcVendorAttrs).name);
    } else if (r.type === "images") {
      images.set(r.id, (r.attributes as CcImageAttrs).src);
    }
  }
  return { categories, vendors, images };
}

/** Map CloudCart product to our `products` row shape (matching the upsert RPC). */
export function toProductRow(
  p: CcResource<CcProductAttrs>,
  ix: ReturnType<typeof indexIncluded>,
): Record<string, unknown> | null {
  const a = p.attributes;
  if (a.deleted_at) return null;

  const url = `https://drinkbring.com/product/${a.url_handle}`;
  const catId = p.relationships?.category?.data?.id ?? null;
  const venId = p.relationships?.vendor?.data?.id ?? null;
  const imgId = p.relationships?.image?.data?.id ?? null;

  const availability =
    a.is_hidden === 1
      ? "Discontinued"
      : a.active === "no" || a.draft === "yes"
        ? "OutOfStock"
        : "InStock";

  // CloudCart operates in EUR since Bulgaria's euro switch (2026-01-01);
  // price_from is euro cents (4908 = 49.08 EUR). Verified via orders API.
  const priceEur =
    a.price_from != null ? Number((a.price_from / 100).toFixed(2)) : null;

  return {
    url,
    sku: String(p.id),
    name: a.name,
    description: a.description,
    category: catId ? (ix.categories.get(catId) ?? null) : null,
    brand_name: venId ? (ix.vendors.get(venId) ?? null) : null,
    image: imgId ? (ix.images.get(imgId) ?? null) : null,
    price: priceEur,
    currency: "EUR",
    availability,
    scraped_at: a.date_modified || a.date_added,
    cloudcart_id: String(p.id),
    cloudcart_raw: a,
  };
}
