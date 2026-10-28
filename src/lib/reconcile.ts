/**
 * Sheet ↔ live-shop reconciliation („За редакция“).
 *
 * Frina keeps her real inventory in Microinvest and exports it as a sheet
 * (Код / Стока / Група / Количество / Продажна цена). Prices and stock drift
 * from what the DrinkBring storefront shows because a change in Microinvest
 * isn't always mirrored to CloudCart, and the shop then runs out online while
 * the warehouse still has bottles (or keeps selling what the warehouse no
 * longer has). This compares a fresh export against the live shop and reports
 * every difference. Read-only: it never writes anything back.
 *
 * The join key is the Код = the CloudCart variant SKU (authoritative; the local
 * mirror's SKU field is unreliable and NOT used).
 *
 * Signals:
 *   - stock:   warehouse („склад“, the sheet) and site quantities differ. Ranked
 *              by risk (see StockRisk), most dangerous first.
 *   - price:   sheet price ≠ live price (both are meant to be the same number)
 *   - missing: the sheet's code is not on the shop at all
 *   - siteOnly: a live variant with stock whose code is not in the sheet at all.
 *              The Microinvest „Справка количества“ lists only items in stock,
 *              so absence = 0 in the warehouse = an overselling risk.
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
  /** Warehouse (showroom) stock count. */
  quantity: number | null;
};

/** `byName`: matched to the shop product by the name check (#105), not by Код. */
export type ReconcileIssue = "price" | "stock" | "missing" | "dupe" | "siteOnly" | "byName";

/**
 * How a stock difference can hurt, in the order the client asked to see them:
 *   stockout — the site shows 0 while the warehouse has stock (a lost sale)
 *   under    — the site shows less than the warehouse (it runs out online early)
 *   oversell — the site shows stock the warehouse doesn't have at all
 *   over     — the site shows more than the warehouse (can sell bottles that aren't there)
 */
export type StockRisk = "stockout" | "under" | "oversell" | "over";

export const STOCK_RISK_ORDER: StockRisk[] = ["stockout", "under", "oversell", "over"];

export type ReconcileRow = {
  kod: string | null;
  name: string;
  category: string | null;
  /** CloudCart product id (null when the code is not on the shop). */
  productId: number | null;
  sheetPrice: number | null;
  /** Live selling price in EUR (null when not found or unpriced). */
  livePrice: number | null;
  /** live − sheet, EUR (positive = shop is dearer than the sheet). */
  priceDelta: number | null;
  /** Warehouse quantity from the sheet (0 for a siteOnly row). */
  sheetQty: number | null;
  /** Quantity the site shows. */
  liveQty: number | null;
  /** site − warehouse, both clamped at 0 (negative = site shows fewer). Null when not compared. */
  qtyDelta: number | null;
  stockRisk: StockRisk | null;
  issues: ReconcileIssue[];
};

export type ReconcileSummary = {
  /** Rows in the sheet. */
  total: number;
  matched: number;
  /** Sheet codes not on the shop. */
  missing: number;
  priceDrift: number;
  /** Rows with any stock difference (includes siteOnly). */
  stockDiff: number;
  stockout: number;
  under: number;
  oversell: number;
  over: number;
  /** Live variants with stock that the sheet doesn't list (part of oversell). */
  siteOnly: number;
  inSync: number;
  /** Kept for the activity log / old readers: same as `stockout`. */
  outOfStock: number;
};

export type ReconcileReport = {
  summary: ReconcileSummary;
  /** Only rows with at least one issue, most actionable first. */
  rows: ReconcileRow[];
};

export type ReconcileOptions = {
  /**
   * Also list live variants with stock that the sheet doesn't contain. Only
   * meaningful when the sheet is the full warehouse stock list. Default: on
   * whenever the sheet has a quantity column.
   */
  siteOnly?: boolean;
};

// A cent of rounding is not a real price change.
const PRICE_EPS = 0.01;

/** Stock as a shop would count it: unknown or negative = none. */
const stockOf = (q: number | null | undefined): number => (q != null && q > 0 ? q : 0);

/** Classify a warehouse/site pair; null when they agree. */
export function classifyStock(warehouse: number | null, site: number | null): StockRisk | null {
  const w = stockOf(warehouse);
  const s = stockOf(site);
  if (w === s) return null;
  if (w > s) return s === 0 ? "stockout" : "under";
  return w === 0 ? "oversell" : "over";
}

/** Sort rank: stock rows by risk, then price-only, then not-on-shop. */
function rankOf(row: ReconcileRow): number {
  if (row.stockRisk) return STOCK_RISK_ORDER.indexOf(row.stockRisk);
  if (row.issues.includes("price")) return STOCK_RISK_ORDER.length;
  if (row.issues.includes("missing")) return STOCK_RISK_ORDER.length + 2;
  return STOCK_RISK_ORDER.length + 1; // dupe-only
}

export function compareRows(a: ReconcileRow, b: ReconcileRow): number {
  return (
    rankOf(a) - rankOf(b) ||
    Math.abs(b.qtyDelta ?? 0) - Math.abs(a.qtyDelta ?? 0) ||
    Math.abs(b.priceDelta ?? 0) - Math.abs(a.priceDelta ?? 0) ||
    (a.kod ?? "").localeCompare(b.kod ?? "", "bg", { numeric: true })
  );
}

export function reconcile(
  input: ReconcileInput[],
  bySku: Map<string, LiveVariant>,
  dupeSkus: Set<string> = new Set(),
  opts: ReconcileOptions = {},
): ReconcileReport {
  // Without a quantity column there is nothing to compare stock against.
  const compareStock = input.some((r) => r.quantity != null);
  const listSiteOnly = opts.siteOnly ?? compareStock;

  const rows: ReconcileRow[] = [];
  const s: ReconcileSummary = {
    total: input.length,
    matched: 0,
    missing: 0,
    priceDrift: 0,
    stockDiff: 0,
    stockout: 0,
    under: 0,
    oversell: 0,
    over: 0,
    siteOnly: 0,
    inSync: 0,
    outOfStock: 0,
  };
  const countRisk = (risk: StockRisk) => {
    s.stockDiff++;
    s[risk]++;
  };

  const seenKod = new Set<string>();

  for (const r of input) {
    const kod = r.kod?.trim() || null;
    if (kod) seenKod.add(kod);
    const live = kod ? bySku.get(kod) : undefined;

    if (!live) {
      s.missing++;
      rows.push({
        kod,
        name: r.name,
        category: r.category,
        productId: null,
        sheetPrice: r.price,
        livePrice: null,
        priceDelta: null,
        sheetQty: r.quantity,
        liveQty: null,
        qtyDelta: null,
        stockRisk: null,
        issues: ["missing"],
      });
      continue;
    }

    s.matched++;
    const livePrice = live.priceCents != null ? live.priceCents / 100 : null;
    const issues: ReconcileIssue[] = [];

    const stockRisk = compareStock ? classifyStock(r.quantity, live.quantity) : null;
    if (stockRisk) {
      issues.push("stock");
      countRisk(stockRisk);
    }
    if (r.price != null && livePrice != null && Math.abs(livePrice - r.price) >= PRICE_EPS) {
      issues.push("price");
      s.priceDrift++;
    }
    if (kod && dupeSkus.has(kod)) issues.push("dupe");

    if (issues.length === 0) {
      s.inSync++;
      continue;
    }

    rows.push({
      kod,
      name: r.name,
      category: r.category,
      productId: live.productId,
      sheetPrice: r.price,
      livePrice,
      priceDelta:
        r.price != null && livePrice != null
          ? Math.round((livePrice - r.price) * 100) / 100
          : null,
      sheetQty: r.quantity,
      liveQty: live.quantity,
      qtyDelta: compareStock ? stockOf(live.quantity) - stockOf(r.quantity) : null,
      stockRisk,
      issues,
    });
  }

  if (listSiteOnly) {
    for (const [sku, live] of bySku) {
      if (seenKod.has(sku) || stockOf(live.quantity) === 0) continue;
      countRisk("oversell");
      s.siteOnly++;
      const issues: ReconcileIssue[] = ["stock", "siteOnly"];
      if (dupeSkus.has(sku)) issues.push("dupe");
      rows.push({
        kod: sku,
        // Filled in by the caller from the product mirror; the variant has no name.
        name: "",
        category: null,
        productId: live.productId,
        sheetPrice: null,
        livePrice: live.priceCents != null ? live.priceCents / 100 : null,
        priceDelta: null,
        sheetQty: 0,
        liveQty: live.quantity,
        qtyDelta: stockOf(live.quantity),
        stockRisk: "oversell",
        issues,
      });
    }
  }

  s.outOfStock = s.stockout;
  rows.sort(compareRows);
  return { summary: s, rows };
}

/* --- views + export (shared by the screen and the tests) ------------------ */

export type ReconcileFilter = "stock" | "price" | "all" | "missing";

/** „За редакция“ filters. `all` = every stock or price difference (not the off-shop codes). */
export function filterRows(rows: ReconcileRow[], filter: ReconcileFilter): ReconcileRow[] {
  switch (filter) {
    case "stock":
      return rows.filter((r) => r.issues.includes("stock"));
    case "price":
      return rows.filter((r) => r.issues.includes("price"));
    case "missing":
      return rows.filter((r) => r.issues.includes("missing"));
    case "all":
      return rows.filter((r) => r.issues.includes("stock") || r.issues.includes("price"));
  }
}

export const STOCK_RISK_LABEL: Record<StockRisk, string> = {
  stockout: "Изчерпан в сайта",
  under: "Сайтът показва по-малко",
  oversell: "Няма го в склада",
  over: "Сайтът показва повече",
};

/** Admin edit page of a product in the CloudCart back office. */
export function cloudcartAdminProductUrl(shopOrigin: string, productId: number): string {
  return `${shopOrigin.replace(/\/+$/, "")}/admin/products/edit/${productId}`;
}

/** The product in the dashboard: the price monitor searched by its CloudCart id. */
export function dashboardProductHref(productId: number): string {
  return `/competitors?q=${productId}`;
}

const CSV_HEADERS = [
  "Код",
  "Продукт",
  "Група",
  "Склад (бр.)",
  "Сайт (бр.)",
  "Разлика (сайт - склад)",
  "Риск",
  "Цена сайт (EUR)",
  "Цена файл (EUR)",
  "Разлика в цена (EUR)",
  "Бележки",
  "CloudCart ID",
];

function csvEscape(v: string): string {
  return /[";\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

const money = (n: number | null) => (n == null ? "" : n.toFixed(2));
const num = (n: number | null) => (n == null ? "" : String(n));

/** `;`-separated CSV (BG Excel), no BOM: the caller prepends it for the download. */
export function rowsToCsv(rows: ReconcileRow[]): string {
  const lines = [CSV_HEADERS.join(";")];
  for (const r of rows) {
    const notes = [
      r.issues.includes("siteOnly") ? "няма го във файла" : "",
      r.issues.includes("missing") ? "не е в магазина" : "",
      r.issues.includes("dupe") ? "дублиран код" : "",
      r.issues.includes("byName") ? "свързан по име, не по код" : "",
    ].filter(Boolean);
    lines.push(
      [
        r.kod ?? "",
        r.name,
        r.category ?? "",
        num(r.sheetQty),
        num(r.liveQty),
        num(r.qtyDelta),
        r.stockRisk ? STOCK_RISK_LABEL[r.stockRisk] : "",
        money(r.livePrice),
        money(r.sheetPrice),
        r.issues.includes("price") ? money(r.priceDelta) : "",
        notes.join(", "),
        r.productId != null ? String(r.productId) : "",
      ]
        .map(csvEscape)
        .join(";"),
    );
  }
  return lines.join("\r\n");
}
