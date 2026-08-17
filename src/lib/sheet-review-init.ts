/**
 * Turn freshly parsed sheet rows into review rows.
 *
 * Extracted from ReviewSheet so the SERVER can build the same state when an
 * upload is saved straight into a „За одобрение" batch. Both paths must agree
 * exactly — the reviewer has to see the same name and category whether the rows
 * were initialised in the browser or in the upload route.
 *
 * Pure: no DOM, no network, safe to import on either side.
 */
import { resolveCategoryId, applyCategoryNamePrefix } from "@/lib/category-map";
import type { CcCategory } from "@/lib/cloudcart";
import type { ParsedSheetRow, ReviewRow, ReviewState } from "@/lib/sheet-review-store";
import type { ParseResult } from "@/lib/sheet-parser";

export function initReviewRows(
  rows: ParsedSheetRow[],
  categories: CcCategory[],
): ReviewRow[] {
  return rows.map((r, i) => {
    const categoryId = resolveCategoryId(r.category, r.country, r.name);
    // Live-catalog naming convention: lead with the Bulgarian type word
    // („Водка Beluga", „Бяло вино Manzanos"). Applied once here so the reviewer
    // sees exactly the name that will be created; still editable.
    const catName = categories.find((c) => c.id === categoryId)?.name;
    return {
      id: `r${i}`,
      name: applyCategoryNamePrefix(r.name, catName),
      sku: r.sku,
      category: r.category,
      brand: r.brand,
      categoryId,
      price: r.price,
      quantity: r.quantity,
      live: r.live,
      specs: r.specs,
      duplicate: r.duplicate ?? null,
      alternatives: r.alternatives ?? [],
      status: "pending" as const,
      description: "",
      subheading: "",
    };
  });
}

export function initReviewState(
  payload: { rows: ParsedSheetRow[]; mapping: ParseResult["mapping"]; fileName: string },
  categories: CcCategory[],
): ReviewState {
  return {
    rows: initReviewRows(payload.rows, categories),
    mapping: payload.mapping,
    fileName: payload.fileName,
  };
}
