/**
 * Server side of „За редакция“ (see src/lib/za-redakcia.ts): the cached list
 * and the refresh that rebuilds it.
 *
 * Cache: the existing `app_settings` key/value table (db/040), key
 * `za_redakcia_last`. No migration. Holds only the difference rows (codes,
 * names, prices, quantities, dates), never the sheet file.
 *
 * Refresh: latest goods sheet (a saved review batch) + one read-only pass over
 * the live shop (getLiveCatalogSnapshot, GET only). Never writes to CloudCart.
 */
import { getSetting, setSetting } from "@/lib/app-settings";
import { getLiveCatalogSnapshot } from "@/lib/cloudcart";
import { getLatestGoodsSheetBatch, getNewestBatchCreatedAt } from "@/lib/review-batches";
import { logActivity } from "@/lib/activity-log";
import {
  buildZaRedakcia,
  isStale,
  needsRefresh,
  summarize,
  type StoredZaRedakcia,
} from "@/lib/za-redakcia";

const KEY = "za_redakcia_last";

// The product window (months) is the owner's shared setting: read it with
// getProductWindowMonths() from src/lib/product-window-settings.ts.

export async function getStoredZaRedakcia(): Promise<StoredZaRedakcia | null> {
  const v = await getSetting<StoredZaRedakcia>(KEY);
  return v && typeof v === "object" && v.version === 1 && Array.isArray(v.rows) ? v : null;
}

/** https://drinkbring.com from CLOUDCART_API_BASE (https://drinkbring.com/api/v2). */
function shopOrigin(): string | null {
  try {
    const base = process.env.CLOUDCART_API_BASE;
    return base ? new URL(base).origin : null;
  } catch {
    return null;
  }
}

export type ZaRefreshResult =
  | { kind: "ok"; data: StoredZaRedakcia; refreshed: boolean; saved: boolean }
  | { kind: "no-sheet"; data: StoredZaRedakcia | null };

// One refresh at a time per server instance: two people opening the tab at once
// share the same live read instead of doubling the CloudCart requests.
let inflight: Promise<ZaRefreshResult> | null = null;

/**
 * Bring the cached list up to date. Without `force`, does the slow live read
 * only when the cache is older than 24h or the goods sheet changed; otherwise
 * it returns the cache (after noting the newest batch it has seen).
 */
export function refreshZaRedakcia(opts: {
  force?: boolean;
  userId?: string | null;
  userEmail?: string | null;
}): Promise<ZaRefreshResult> {
  if (inflight) return inflight;
  inflight = doRefresh(opts).finally(() => {
    inflight = null;
  });
  return inflight;
}

async function doRefresh({
  force = false,
  userId = null,
  userEmail = null,
}: {
  force?: boolean;
  userId?: string | null;
  userEmail?: string | null;
}): Promise<ZaRefreshResult> {
  const [stored, newest] = await Promise.all([getStoredZaRedakcia(), getNewestBatchCreatedAt()]);
  if (!force && stored && !needsRefresh(stored, newest)) {
    return { kind: "ok", data: stored, refreshed: false, saved: true };
  }

  const sheet = await getLatestGoodsSheetBatch();
  if (!sheet) return { kind: "no-sheet", data: stored };

  // A newer batch that isn't a goods sheet (e.g. only new products): keep the
  // fresh-enough cache, just remember we've looked.
  if (!force && stored && stored.sheet.batchId === sheet.id && !isStale(stored.checkedAt)) {
    const next = { ...stored, latestBatchSeenAt: newest };
    const saved = await setSetting(KEY, next, userId);
    return { kind: "ok", data: next, refreshed: false, saved: saved.ok };
  }

  const snap = await getLiveCatalogSnapshot();
  const built = buildZaRedakcia(sheet.state, snap);
  const data: StoredZaRedakcia = {
    version: 1,
    sheet: {
      batchId: sheet.id,
      title: sheet.title,
      fileName: sheet.fileName ?? sheet.state.fileName ?? null,
      uploadedAt: sheet.createdAt,
      rows: sheet.state.rows.length,
    },
    rows: built.rows,
    matched: built.matched,
    inSync: built.inSync,
    hasQuantity: built.hasQuantity,
    shopOrigin: shopOrigin(),
    checkedAt: new Date().toISOString(),
    checkedBy: userEmail,
    latestBatchSeenAt: newest,
  };
  const saved = await setSetting(KEY, data, userId);

  const s = summarize(data.rows);
  await logActivity({
    action: "catalog.za_redakcia",
    entityType: "catalog",
    entityLabel: data.sheet.fileName ?? data.sheet.title,
    status: "checked",
    metadata: {
      forced: force,
      matched: data.matched,
      stockDiff: s.stockDiff,
      priceDrift: s.priceDrift,
      stockout: s.stockout,
      oversell: s.oversell,
    },
  });

  return { kind: "ok", data, refreshed: true, saved: saved.ok };
}
