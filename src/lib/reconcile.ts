/**
 * Sheet ↔ live-shop reconciliation.
 *
 * Frina keeps her real inventory in Microinvest and exports it as a sheet
 * (Код / Стока / Група / Количество / Продажна цена). Prices and stock drift
 * from what the DrinkBring storefront shows because a change in Microinvest
 * isn't always mirrored to CloudCart. This compares a fresh export against the
 * live shop and reports the drift. Read-only: it never writes anything back.
 *
 * The join key is the Код = the CloudCart variant SKU (authoritative, ~91% of
 * codes resolve live; the local mirror's SKU field is unreliable and NOT used).
 *
 * Two signals matter, per her ask:
 *   - price:   sheet price ≠ live price (both are meant to be the same number)
 *   - oos:     live stock is 0 while she still has the bottle in the showroom
 *              ("количеството в DrinkBring да е 0") — a lost sale on something
 *              she has. The reverse (shop has stock) is not flagged: showroom
 *              and online are different pools, so equal counts aren't expected.
 */
import type { LiveVariant } from "@/lib/cloudcart";

/** One product from the parsed sheet (only the fields the reconcile needs). */
export type ReconcileInput = {
  /** Microinvest Код = CloudCart variant SKU. */
  kod: string | null;
  name: string;
  category: string | null;
  /** Sheet selling price in EUR. */
  price: number | null;
  /** Showroom stock count. */
  quantity: number | null;
};

export type ReconcileIssue = "price" | "oos" | "missing" | "dupe";

export type ReconcileRow = {
  kod: string | null;
  name: string;
  category: string | null;
  sheetPrice: number | null;
  /** Live selling price in EUR (null when not found or unpriced). */
  livePrice: number | null;
  /** live − sheet, EUR (positive = shop is dearer than the sheet). */
  priceDelta: number | null;
  sheetQty: number | null;
  liveQty: number | null;
  issues: ReconcileIssue[];
};

export type ReconcileReport = {
  summary: {
    total: number;
    matched: number;
    missing: number;
    priceDrift: number;
    outOfStock: number;
    inSync: number;
  };
  /** Only rows with at least one issue, most actionable first. */
  rows: ReconcileRow[];
};

// A cent of rounding is not a real price change.
const PRICE_EPS = 0.01;

export function reconcile(
  input: ReconcileInput[],
  bySku: Map<string, LiveVariant>,
  dupeSkus: Set<string> = new Set(),
): ReconcileReport {
  const rows: ReconcileRow[] = [];
  let matched = 0;
  let missing = 0;
  let priceDrift = 0;
  let outOfStock = 0;
  let inSync = 0;

  for (const r of input) {
    const kod = r.kod?.trim() || null;
    const live = kod ? bySku.get(kod) : undefined;

    if (!live) {
      missing++;
      rows.push({
        kod,
        name: r.name,
        category: r.category,
        sheetPrice: r.price,
        livePrice: null,
        priceDelta: null,
        sheetQty: r.quantity,
        liveQty: null,
        issues: ["missing"],
      });
      continue;
    }

    matched++;
    const livePrice = live.priceCents != null ? live.priceCents / 100 : null;
    const issues: ReconcileIssue[] = [];

    if (r.price != null && livePrice != null && Math.abs(livePrice - r.price) >= PRICE_EPS) {
      issues.push("price");
      priceDrift++;
    }
    // Out of stock online while she has showroom stock.
    if ((live.quantity == null || live.quantity <= 0) && (r.quantity ?? 0) > 0) {
      issues.push("oos");
      outOfStock++;
    }
    if (kod && dupeSkus.has(kod)) issues.push("dupe");

    if (issues.length === 0) {
      inSync++;
      continue;
    }

    rows.push({
      kod,
      name: r.name,
      category: r.category,
      sheetPrice: r.price,
      livePrice,
      priceDelta:
        r.price != null && livePrice != null
          ? Math.round((livePrice - r.price) * 100) / 100
          : null,
      sheetQty: r.quantity,
      liveQty: live.quantity,
      issues,
    });
  }

  // Out of stock first (a live lost sale), then price drift by size, then the
  // not-found rows last (informational — a code that never resolved).
  const rank = (row: ReconcileRow): number =>
    row.issues.includes("oos") ? 0 : row.issues.includes("price") ? 1 : 2;
  rows.sort(
    (a, b) => rank(a) - rank(b) || Math.abs(b.priceDelta ?? 0) - Math.abs(a.priceDelta ?? 0),
  );

  return {
    summary: { total: input.length, matched, missing, priceDrift, outOfStock, inSync },
    rows,
  };
}
