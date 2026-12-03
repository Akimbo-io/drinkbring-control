/**
 * „За редакция“ inside „За одобрение“: the products from the latest uploaded
 * goods sheet that are already in the shop, where the shop's quantity or price
 * differs from the sheet.
 *
 * The sheet side is a saved review batch (the file the team uploads into the
 * approval flow anyway, `catalog_review_batches.state`). The live side is a
 * fresh read of CloudCart (GET only), re-done when the last check is older than
 * 24 hours, when a newer batch has been saved since, or on „Обнови сега“.
 *
 * A row is "in the shop" when its Код is a live variant SKU, or when the
 * duplicate check (#105) is sure it is a specific shop product (single-variant
 * products only, so the numbers compared are unambiguous).
 *
 * Pure functions only (no network, no DB): tested by scripts/_za-redakcia.test.mts.
 * Read-only towards the shop: nothing here can change a product or a price.
 */
import type { LiveCatalogSnapshot, LiveVariant } from "@/lib/cloudcart";
import {
  classifyStock,
  compareRows,
  type ReconcileIssue,
  type ReconcileRow,
} from "@/lib/reconcile";
import { dedupState, type ParsedSheetRow, type ReviewState } from "@/lib/sheet-review-store";
import { isRecentProduct } from "@/lib/product-window";

/** The live side is re-read when the last check is older than this. */
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

// A cent of rounding is not a real price change (same as reconcile.ts).
const PRICE_EPS = 0.01;

const stockOf = (q: number | null | undefined): number => (q != null && q > 0 ? q : 0);

/** One difference row: the #104 report row plus the product's CloudCart dates. */
export type ZaRow = ReconcileRow & {
  dateAdded: string | null;
  dateModified: string | null;
};

/** Which uploaded goods sheet the sheet side comes from. */
export type ZaSheetRef = {
  batchId: string;
  title: string;
  fileName: string | null;
  /** When the batch was saved (= when the file was uploaded into the flow). */
  uploadedAt: string;
  /** Rows in that sheet. */
  rows: number;
};

/** What is cached in app_settings between checks. */
export type StoredZaRedakcia = {
  version: 1;
  sheet: ZaSheetRef;
  /** Only rows with a stock or price difference, most risky first. */
  rows: ZaRow[];
  /** Sheet rows found in the shop (by Код or by the name check). */
  matched: number;
  /** Of those, how many agree on both stock and price. */
  inSync: number;
  /** Whether the sheet had a quantity column at all. */
  hasQuantity: boolean;
  /** Shop origin for the CloudCart admin links. */
  shopOrigin: string | null;
  /** ISO time of the live read. */
  checkedAt: string;
  checkedBy: string | null;
  /** created_at of the newest saved batch at check time: a newer one = re-check. */
  latestBatchSeenAt: string | null;
};

/** The parts of the live snapshot the builder reads. */
export type ZaSnapshot = Pick<
  LiveCatalogSnapshot,
  "bySku" | "dupeSkus" | "byProductId" | "variantCount" | "products"
>;

/* --- which batch is "the goods sheet" ------------------------------------ */

/**
 * A goods sheet = a batch with products already in the shop (a Код match at
 * upload time, or a sure name match). A batch of only new products is not one:
 * it must never hide the real stock list behind it.
 */
export function isGoodsSheet(state: ReviewState | null | undefined): boolean {
  if (!state || !Array.isArray(state.rows)) return false;
  return state.rows.some(
    (r) =>
      !!r.live ||
      (dedupState(r) === "duplicate" && (r.duplicate?.productId ?? -1) > 0),
  );
}

/**
 * The part of a goods sheet that „За редакция“ reads, for the copy kept from each
 * upload (review-batches.ts). It drops the heavy fields (AI copy, images, notes)
 * and keeps every field buildZaRedakcia and isGoodsSheet read, so the copy builds
 * the same list the full sheet would.
 */
export function compactGoodsState(state: ReviewState): ReviewState {
  return {
    fileName: state.fileName,
    mapping: state.mapping,
    rows: state.rows.map((r) => ({
      id: r.id,
      name: r.name,
      sku: r.sku,
      category: r.category,
      categoryId: r.categoryId,
      price: r.price,
      quantity: r.quantity ?? null,
      status: r.status,
      description: "",
      live: r.live ?? null,
      duplicate: r.duplicate ?? null,
      ...(r.dedupMark ? { dedupMark: r.dedupMark } : {}),
    })),
  };
}

/**
 * The goods sheet inside a fresh upload, or null when the file is not a stock
 * list. A stock list has a quantity column and is mostly products the shop already
 * has. A supplier's order is mostly new (99 rows, 18 in the shop on 24 Nov 2026)
 * and must not replace the full list (2616 rows, 1677 in the shop on 12 Nov 2026).
 */
export function goodsStateFromUpload(
  rows: ParsedSheetRow[],
  mapping: ReviewState["mapping"],
  fileName: string,
): ReviewState | null {
  const inShop = rows.filter((r) => r.live != null).length;
  if (inShop * 2 <= rows.length || !rows.some((r) => r.quantity != null)) return null;
  return compactGoodsState({
    fileName,
    mapping,
    rows: rows.map((r, i) => ({
      id: `u${i}`,
      name: r.name,
      sku: r.sku,
      category: r.category,
      categoryId: 0, // not read by the comparison
      price: r.price,
      quantity: r.quantity,
      status: "pending",
      description: "",
      live: r.live,
      duplicate: r.duplicate,
    })),
  });
}

/** The newest goods sheet among batches (any order in, newest createdAt wins). */
export function pickGoodsSheet<T extends { createdAt: string; state: ReviewState | null }>(
  batches: T[],
): T | null {
  const sorted = [...batches].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return sorted.find((b) => isGoodsSheet(b.state)) ?? null;
}

/* --- freshness ------------------------------------------------------------ */

/** True when there is no check, it is unreadable, or older than `maxAgeMs`. */
export function isStale(
  checkedAt: string | null | undefined,
  now: number = Date.now(),
  maxAgeMs: number = STALE_AFTER_MS,
): boolean {
  if (!checkedAt) return true;
  const t = Date.parse(checkedAt);
  if (!Number.isFinite(t)) return true;
  return now - t >= maxAgeMs;
}

/**
 * Should opening the tab re-check? Yes when nothing is cached, the check is
 * older than 24h, or a batch was saved after the last check (it may be a newer
 * goods sheet).
 */
export function needsRefresh(
  stored: Pick<StoredZaRedakcia, "checkedAt" | "latestBatchSeenAt"> | null | undefined,
  newestBatchCreatedAt: string | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!stored) return true;
  if (isStale(stored.checkedAt, now)) return true;
  if (!newestBatchCreatedAt) return false;
  const newest = Date.parse(newestBatchCreatedAt);
  const seen = stored.latestBatchSeenAt ? Date.parse(stored.latestBatchSeenAt) : NaN;
  if (!Number.isFinite(newest)) return false;
  return !Number.isFinite(seen) || newest > seen;
}

/* --- the list ------------------------------------------------------------- */

export function buildZaRedakcia(
  state: ReviewState,
  snap: ZaSnapshot,
): { rows: ZaRow[]; matched: number; inSync: number; hasQuantity: boolean } {
  const hasQuantity = state.rows.some((r) => r.quantity != null);
  const rows: ZaRow[] = [];
  let matched = 0;
  let inSync = 0;
  const seenKod = new Set<string>();
  const seenProduct = new Set<number>();

  for (const r of state.rows) {
    const kod = r.sku?.trim() || null;
    if (kod) {
      if (seenKod.has(kod)) continue; // the same Код twice in one sheet: first wins
      seenKod.add(kod);
    }

    let live: LiveVariant | undefined = kod ? snap.bySku.get(kod) : undefined;
    let byName = false;
    if (!live && dedupState(r) === "duplicate") {
      const pid = r.duplicate?.productId ?? -1;
      // Only a single-variant product: otherwise we can't tell which size it is.
      if (pid > 0 && (snap.variantCount.get(pid) ?? 0) === 1) {
        live = snap.byProductId.get(pid);
        byName = !!live;
      }
    }
    if (!live) continue;

    const pid = live.productId;
    // A variant of a deleted product is not "in the shop".
    if (pid != null && snap.products.size > 0 && !snap.products.has(pid)) continue;
    if (pid != null) {
      if (seenProduct.has(pid)) continue; // two sheet rows on one product: first wins
      seenProduct.add(pid);
    }

    matched++;
    const livePrice = live.priceCents != null ? live.priceCents / 100 : null;
    const issues: ReconcileIssue[] = [];
    const stockRisk = hasQuantity ? classifyStock(r.quantity ?? null, live.quantity) : null;
    if (stockRisk) issues.push("stock");
    const priceDiff =
      r.price != null && livePrice != null && Math.abs(livePrice - r.price) >= PRICE_EPS;
    if (priceDiff) issues.push("price");

    if (issues.length === 0) {
      inSync++;
      continue;
    }
    if (kod && !byName && snap.dupeSkus.has(kod)) issues.push("dupe");
    if (byName) issues.push("byName");

    const meta = pid != null ? snap.products.get(pid) : undefined;
    rows.push({
      kod,
      name: r.name || meta?.name || (pid != null ? `Продукт #${pid}` : ""),
      category: r.category,
      productId: pid,
      sheetPrice: r.price,
      livePrice,
      priceDelta:
        r.price != null && livePrice != null
          ? Math.round((livePrice - r.price) * 100) / 100
          : null,
      sheetQty: r.quantity ?? null,
      liveQty: live.quantity,
      qtyDelta: hasQuantity ? stockOf(live.quantity) - stockOf(r.quantity) : null,
      stockRisk,
      issues,
      dateAdded: meta?.dateAdded ?? null,
      dateModified: meta?.dateModified ?? null,
    });
  }

  rows.sort(compareRows);
  return { rows, matched, inSync, hasQuantity };
}

/* --- views ---------------------------------------------------------------- */

/**
 * The window rule for one row (shared src/lib/product-window.ts). Stock on
 * either side counts as "has stock". A row whose dates we couldn't read is
 * never hidden (the helper is fail-open on unknown dates).
 */
export function rowIsRecent(row: ZaRow, months: number, now: Date = new Date()): boolean {
  return isRecentProduct(
    {
      date_modified: row.dateModified,
      date_added: row.dateAdded,
      quantity: Math.max(stockOf(row.sheetQty), stockOf(row.liveQty)),
    },
    { months, now },
  );
}

export function splitByWindow(
  rows: ZaRow[],
  months: number,
  now: Date = new Date(),
): { recent: ZaRow[]; older: ZaRow[] } {
  const recent: ZaRow[] = [];
  const older: ZaRow[] = [];
  for (const r of rows) (rowIsRecent(r, months, now) ? recent : older).push(r);
  return { recent, older };
}

export type ZaSummary = {
  stockDiff: number;
  stockout: number;
  under: number;
  oversell: number;
  over: number;
  priceDrift: number;
};

/** Tile counts for whatever rows are on screen. */
export function summarize(rows: ZaRow[]): ZaSummary {
  const s: ZaSummary = { stockDiff: 0, stockout: 0, under: 0, oversell: 0, over: 0, priceDrift: 0 };
  for (const r of rows) {
    if (r.stockRisk) {
      s.stockDiff++;
      s[r.stockRisk]++;
    }
    if (r.issues.includes("price")) s.priceDrift++;
  }
  return s;
}
