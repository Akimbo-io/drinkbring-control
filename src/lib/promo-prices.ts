/**
 * Promo prices from CloudCart's own API (pure rules, no network).
 *
 * The product and variant endpoints carry only the regular price, but
 * GET /product-to-discount lists every fixed promo price the team set in the
 * shop. On 2026-12-03 it matched the storefront on 148 of 148 promo products
 * seen that day, and on 30 of 30 products where our stored price disagreed the
 * shop page agreed with the API. Unlike the old storefront sweep it works from
 * any IP, also covers products with no stock, and so clears ended promos too.
 */

/** One row of GET /product-to-discount (prices in euro cents). */
export type CcProductDiscount = {
  product_id: number;
  discount_id: number;
  customer_group_id: number | null;
  active: number;
  price: number | null;
  date_start: string | null;
  date_end: string | null;
};

/** One row of GET /discounts (a campaign). */
export type CcDiscountCampaign = {
  id: number;
  name: string;
  code: string | null;
  order_over: number | null;
  active: "yes" | "no";
  date_start: string | null;
  date_end: string | null;
};

export type PromoRow = { cloudcart_id: number; discount_price: number | null };

const inWindow = (x: { date_start: string | null; date_end: string | null }, now: number) =>
  (!x.date_start || Date.parse(x.date_start) <= now) && (!x.date_end || Date.parse(x.date_end) >= now);

/** Live promo price in EUR per CloudCart product id (lowest when several). */
export function livePromoPrices(entries: CcProductDiscount[], now: number = Date.now()): Map<number, number> {
  const out = new Map<number, number>();
  for (const e of entries) {
    // A customer-group price is not what the public sees on the site.
    if (Number(e.active) !== 1 || e.customer_group_id != null || !inWindow(e, now)) continue;
    if (e.price == null || !(Number(e.price) > 0)) continue;
    const id = Number(e.product_id);
    const eur = Math.round(Number(e.price)) / 100;
    const prev = out.get(id);
    if (prev == null || eur < prev) out.set(id, eur);
  }
  return out;
}

/**
 * Campaigns running now that lower site prices without listing their products
 * (for example a percentage on a whole category). The API list cannot price
 * them, so the caller must say so instead of showing an incomplete list as
 * complete. Coupon codes and "order over X" campaigns don't change site prices.
 */
export function campaignsWithoutPrices(
  campaigns: CcDiscountCampaign[],
  entries: CcProductDiscount[],
  now: number = Date.now(),
): string[] {
  const priced = new Set(entries.map((e) => Number(e.discount_id)));
  return campaigns
    .filter((c) => c.active === "yes" && !c.code && !c.order_over && inWindow(c, now) && !priced.has(Number(c.id)))
    .map((c) => c.name);
}

/**
 * Rows for products_discounts_record: every live promo, plus a null for each
 * product that still carries a stored promo the shop has ended. `clearEnded` is
 * off while a campaign we can't price is running, so a real promo is never wiped.
 */
export function promoRows(
  live: Map<number, number>,
  storedPromoIds: Iterable<number>,
  clearEnded = true,
): PromoRow[] {
  const rows: PromoRow[] = [...live].map(([cloudcart_id, discount_price]) => ({ cloudcart_id, discount_price }));
  if (clearEnded) {
    for (const id of new Set(storedPromoIds)) {
      if (!live.has(id)) rows.push({ cloudcart_id: id, discount_price: null });
    }
  }
  return rows;
}
