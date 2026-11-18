/**
 * Stock rules for products the dashboard creates in CloudCart.
 *
 * Client decision (meeting 28 Oct 2026): every new product TRACKS its quantity
 * („Проследяване на количеството" ticked), so the shop stops selling it at 0
 * instead of treating it as infinitely available. Selling without stock is an
 * explicit, per-product opt-out in the review drawer.
 *
 * Pure functions, no network: shared by the create route, the review UI and
 * the unit test (scripts/_catalog-stock.test.mts).
 */

export type StockInput = {
  /** Showroom stock from the sheet's „Количество" column / the review drawer.
   *  null / undefined = unknown (the sheet had no quantity). */
  quantity?: number | null;
  /** Explicit opt-out: true = sell regardless of stock (tracking off). Anything
   *  else, including a missing field from an older client, means tracking ON. */
  sellWithoutStock?: boolean | null;
};

/** CloudCart `tracking` attribute for a new product. ON unless explicitly opted out. */
export function stockTrackingFor(p: StockInput): "yes" | "no" {
  return p.sellWithoutStock === true ? "no" : "yes";
}

/** True when the quantity is a real number we can send (0 counts as known). */
export function isQuantityKnown(q: number | null | undefined): q is number {
  return q != null && Number.isFinite(Number(q));
}

/** Variant quantity to send on create: the sheet/drawer value as a non-negative
 *  integer, or 0 when unknown. With tracking on, 0 = out of stock. */
export function createQuantityFor(p: StockInput): number {
  return isQuantityKnown(p.quantity) ? Math.max(0, Math.round(Number(p.quantity))) : 0;
}

/** Stock count to write when an EXISTING product is updated in place, or null
 *  when there is nothing to write: the sheet had no quantity (a blank cell must
 *  never zero out a product), or the shop already shows that count.
 *  `liveQuantity` is the variant's count read from the shop at write time. */
export function updateQuantityFor(
  sheetQuantity: number | null | undefined,
  liveQuantity: number | null | undefined,
): number | null {
  if (!isQuantityKnown(sheetQuantity)) return null;
  const qty = createQuantityFor({ quantity: sheetQuantity });
  return liveQuantity != null && Number(liveQuantity) === qty ? null : qty;
}

/** What the reviewer should know before creating, or null when all is fine.
 *  `unknown` = no quantity, `zero` = quantity 0; both mean the product goes
 *  live as out of stock because tracking is on. */
export function stockNotice(p: StockInput): "unknown" | "zero" | null {
  if (stockTrackingFor(p) === "no") return null;
  if (!isQuantityKnown(p.quantity)) return "unknown";
  return createQuantityFor(p) === 0 ? "zero" : null;
}
