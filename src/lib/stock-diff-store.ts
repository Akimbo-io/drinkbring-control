/**
 * The last „За редакция“ (sheet ↔ shop) result, so the screen still shows it
 * after a reload or on another device. Stored in the existing `app_settings`
 * key/value table (db/040) under one key, overwritten by each new upload: no
 * migration needed, readable by every logged-in user like the rest of that
 * table. Holds only the report (codes, names, prices, quantities), never the
 * uploaded file itself.
 */
import { getSetting, setSetting } from "@/lib/app-settings";
import type { ReconcileReport } from "@/lib/reconcile";

const KEY = "stock_diff_last";

export type StoredStockDiff = {
  report: ReconcileReport;
  fileName: string;
  /** Whether the sheet carried a stock column at all. */
  hasQuantity: boolean;
  liveVariants: number;
  /** Shop origin for the CloudCart admin links, e.g. https://drinkbring.com */
  shopOrigin: string | null;
  /** ISO time of the upload. */
  checkedAt: string;
  checkedBy: string | null;
};

export async function getLastStockDiff(): Promise<StoredStockDiff | null> {
  const v = await getSetting<StoredStockDiff>(KEY);
  return v && typeof v === "object" && "report" in v ? v : null;
}

export async function saveLastStockDiff(
  data: StoredStockDiff,
  userId?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  return setSetting(KEY, data, userId);
}
