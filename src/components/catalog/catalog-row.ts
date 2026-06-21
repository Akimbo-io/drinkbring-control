/**
 * Normalized row shape the catalog table renders, regardless of which stage's
 * loader produced it (getPendingPushes for approve/to-push, getProducts for
 * all/no-desc). The server maps both sources into this; unknown fields are null
 * and render as "—" — never fabricated.
 */
export type CatalogAiStatus = "approve" | "approved" | "pushed" | "none";

export type CatalogRow = {
  /** CloudCart id — the key everything (selection, preview, commit) hangs on. */
  cloudcartId: number | null;
  name: string;
  url: string | null;
  sku: string | null;
  category: string | null;
  price: number | null;
  /** Real product photo URL, or null → the table shows an initials chip. */
  image: string | null;
  /** AI-description lifecycle for the badge column. */
  aiStatus: CatalogAiStatus;
  /** ISO timestamp for the "Обновено" column, or null. */
  updatedAt: string | null;
  /** AI text to fall back to when /preview yields nothing (bulk approve). */
  fallbackText: string | null;
};
