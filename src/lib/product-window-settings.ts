/**
 * Owner setting for the recent-product window (src/lib/product-window.ts).
 *
 * Stored in app_settings (db/040 key/value table) under `product_window` as
 * `{"months": 24}`, changed from Настройки → Ботове (owner only). No migration:
 * app_settings already exists and a missing row simply means the default.
 *
 * Resolution order: app_settings value (clamped 12..36) → env
 * PRODUCT_WINDOW_MONTHS (clamped) → 24. Never throws.
 */
import { getSetting, setSetting } from "@/lib/app-settings";
import { clampWindowMonths, productWindowMonths } from "@/lib/product-window";

export const PRODUCT_WINDOW_SETTING_KEY = "product_window";

export async function getProductWindowMonths(): Promise<number> {
  try {
    const v = await getSetting<{ months?: unknown }>(PRODUCT_WINDOW_SETTING_KEY);
    const fromDb = clampWindowMonths(v?.months);
    if (fromDb != null) return fromDb;
  } catch {
    // fall through to env/default
  }
  return productWindowMonths();
}

export async function setProductWindowMonths(
  months: number,
  updatedBy?: string | null,
): Promise<{ ok: boolean; months: number; error?: string }> {
  const clamped = clampWindowMonths(months);
  if (clamped == null) return { ok: false, months, error: "невалиден брой месеци" };
  const res = await setSetting(PRODUCT_WINDOW_SETTING_KEY, { months: clamped }, updatedBy);
  return { ...res, months: clamped };
}
