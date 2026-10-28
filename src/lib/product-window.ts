/**
 * The "recent product" window: which shop products the automations ("ботовете")
 * are allowed to PROCESS.
 *
 * Client ask (meeting 2026-10-28): the bots kept working on old, sold-out
 * products nobody has touched for years (e.g. Glenfiddich #6866, last changed
 * 2022-01-11, stock 0). Rule: a bot only processes a product that
 *
 *   - was changed in CloudCart within the last N months (default 24, the
 *     owner can set 12-36 in Настройки; `date_modified`, falling back to
 *     `date_added`), OR
 *   - has stock (> 0): a bottle on the shelf is always worth processing,
 *     however old its record is.
 *
 * Unknown date (a legacy row with no CloudCart attributes) counts as RECENT
 * (fail-open): the rule must only ever skip what it can prove is old.
 *
 * Where the data comes from, no migration needed: the products mirror stores
 * the full CloudCart attribute blob in `products.cloudcart_raw` (db/013,
 * refreshed on every sync by db/048), which carries `date_modified` and
 * `date_added`; `products.stock_qty` (db/053) carries the variant stock.
 * Select them with RECENT_PRODUCT_SELECT.
 *
 * Deliberately NOT applied to the mirror itself (the daily catalog sync stays
 * FULL so the dashboard still knows every product) nor to matching that must
 * see every product to stay correct (catalog dedup, the competitor matcher's
 * index) — those keep the full catalog and only label/skip old products.
 *
 * This file is pure (no I/O, client-safe). The owner's setting lives in
 * app_settings.product_window and is read by getProductWindowMonths() in
 * src/lib/product-window-settings.ts; server code passes that `months` in.
 */

export const DEFAULT_PRODUCT_WINDOW_MONTHS = 24;
/** Bounds the owner can choose from (Настройки). 36 = 3 years is the cap. */
export const MIN_PRODUCT_WINDOW_MONTHS = 12;
export const MAX_PRODUCT_WINDOW_MONTHS = 36;

/** PostgREST select fragment for the two CloudCart dates (from the raw
 *  attribute blob). Use when `stock_qty` is already in the column list. */
export const PRODUCT_DATE_SELECT =
  "date_modified:cloudcart_raw->>date_modified, date_added:cloudcart_raw->>date_added";

/** PostgREST select fragment that exposes every field isRecentProduct reads.
 *  Append to a `.from("products").select(...)` column list. */
export const RECENT_PRODUCT_SELECT = `stock_qty, ${PRODUCT_DATE_SELECT}`;

/** The fields the rule looks at. All optional: missing = unknown. */
export type ProductRecency = {
  date_modified?: string | null;
  date_added?: string | null;
  /** Summed variant stock. Also accepted as `quantity` (raw CloudCart shape). */
  stock_qty?: number | string | null;
  quantity?: number | string | null;
};

/** Parse + clamp a months value to 12..36. Blank / non-numeric / <= 0 → null
 *  (caller falls back to the next source). */
export function clampWindowMonths(raw: unknown): number | null {
  if (raw == null || (typeof raw === "string" && raw.trim() === "")) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(MAX_PRODUCT_WINDOW_MONTHS, Math.max(MIN_PRODUCT_WINDOW_MONTHS, Math.round(n)));
}

/** Fallback window when the owner's setting is not available: env
 *  PRODUCT_WINDOW_MONTHS (clamped 12..36), else 24. */
export function productWindowMonths(
  raw: string | undefined = typeof process !== "undefined"
    ? process.env.PRODUCT_WINDOW_MONTHS
    : undefined,
): number {
  return clampWindowMonths(raw) ?? DEFAULT_PRODUCT_WINDOW_MONTHS;
}

/** The oldest change date that still counts as recent. */
export function productWindowCutoff(
  now: Date = new Date(),
  months: number = productWindowMonths(),
): Date {
  const d = new Date(now.getTime());
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
}

/**
 * Parse a CloudCart date. CloudCart returns either ISO ("2022-01-11T09:15:00+02:00")
 * or SQL-style ("2022-01-11 09:15:00"); both are accepted. Returns null when the
 * value is missing or unparseable.
 */
export function parseProductDate(v: string | null | undefined): Date | null {
  if (!v) return null;
  const s = String(v).trim();
  if (!s || s.startsWith("0000")) return null;
  const iso = /^\d{4}-\d{2}-\d{2} \d/.test(s) ? s.replace(" ", "T") : s;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The product's last-change date: date_modified, else date_added, else null. */
export function productLastChanged(p: ProductRecency): Date | null {
  return parseProductDate(p.date_modified) ?? parseProductDate(p.date_added);
}

function stockOf(p: ProductRecency): number | null {
  const raw = p.stock_qty ?? p.quantity;
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * True when a bot may process this product: in stock (> 0), OR changed within
 * the window, OR its date is unknown (fail-open).
 */
export function isRecentProduct(
  p: ProductRecency,
  opts: { now?: Date; months?: number } = {},
): boolean {
  const stock = stockOf(p);
  if (stock != null && stock > 0) return true;
  const changed = productLastChanged(p);
  if (!changed) return true;
  return changed >= productWindowCutoff(opts.now, opts.months);
}

/** Ids of the products a bot may process (see isRecentProduct). Used where
 *  matching must still see the FULL catalog (the competitor matcher) but the
 *  result is only kept for recent products. */
export function recentProductIds<T extends ProductRecency & { id: number }>(
  products: readonly T[],
  opts: { now?: Date; months?: number } = {},
): Set<number> {
  const out = new Set<number>();
  for (const p of products) if (isRecentProduct(p, opts)) out.add(Number(p.id));
  return out;
}

/**
 * The competitor-match filter (nightly cron, src/lib/cron-orchestrator.ts).
 * `top` is the best match found against the FULL catalog index. If it is an
 * old product it is dropped (no price snapshot, no suggestion), never
 * re-routed to the next candidate: the listing IS that old bottle, so giving
 * its price to a different, recent product would be a wrong match.
 */
export function keepRecentMatch<T extends { productId: number }>(
  top: T | null | undefined,
  recentIds: ReadonlySet<number>,
): { match: T | null; skippedOld: boolean } {
  if (!top) return { match: null, skippedOld: false };
  if (!recentIds.has(Number(top.productId))) return { match: null, skippedOld: true };
  return { match: top, skippedOld: false };
}

/** YYYY-MM-DD of the last change, for operator-facing labels. */
export function lastChangedLabel(p: ProductRecency): string | null {
  const d = productLastChanged(p);
  return d ? d.toISOString().slice(0, 10) : null;
}

/**
 * Operator label for a match to an old product, e.g.
 * "стар продукт (последна промяна преди 4 години)". `since` is YYYY-MM-DD.
 */
export function oldProductLabel(since: string, now: Date = new Date()): string {
  const d = parseProductDate(since);
  if (!d) return "стар продукт";
  const months =
    (now.getUTCFullYear() - d.getUTCFullYear()) * 12 + (now.getUTCMonth() - d.getUTCMonth());
  let ago: string;
  if (months >= 24) {
    const years = Math.floor(months / 12);
    ago = `${years} години`;
  } else if (months >= 12) {
    ago = "повече от година";
  } else {
    ago = `${Math.max(1, months)} ${months === 1 ? "месец" : "месеца"}`;
  }
  return `стар продукт (последна промяна преди ${ago})`;
}

/** One-line note shown under product counts in the UI. */
export function productWindowNote(months: number = productWindowMonths()): string {
  return `Ботовете обработват само продукти, променяни през последните ${months} месеца или с наличност.`;
}
