/**
 * Daily-cron orchestrator. Three stages run sequentially:
 *
 *   1. CloudCart resync — pull the full catalog into Supabase. Webhooks
 *      already handle deltas in real time, but the daily refresh acts as a
 *      belt-and-suspenders for events we may have missed (Vercel deploy
 *      window, CloudCart delivery failures, etc).
 *
 *   2. Competitor scrape — fire all working shops in parallel. Wall-clock
 *      becomes the slowest single shop instead of their sum. whiskystore is
 *      now a plain-fetch CloudCart adapter (the old Cloudflare/Playwright
 *      version is gone), and nokov (nokovandson.com) + avanti (avanti-bg.com)
 *      are newly added. Still skipped: meik98 (Cloudflare-gated — needs a
 *      browser the cron environment doesn't have).
 *
 *   3. Match — run the fuzzy matcher over the freshly-scraped raw rows.
 *
 * Designed to fit Vercel Hobby's 300s function cap. If a stage exceeds its
 * own internal budget the caller still gets back a partial summary; nothing
 * is lost because writes are idempotent and the next day's run reconverges.
 * The scrape's wall is set from the time LEFT in the run (cron-budget.ts), so
 * a slow sync shortens the scrape instead of pushing the match past the kill.
 */
import { runCloudcartSync } from "@/lib/cloudcart-sync";
import { getSupabaseSystemClient } from "@/lib/supabase/system";
import * as partydrinks from "@/lib/scrape/partydrinks.mjs";
import * as drinkstrade from "@/lib/scrape/drinkstrade.mjs";
import * as sid from "@/lib/scrape/sid-shop.mjs";
import * as whiskeybrands from "@/lib/scrape/whiskeybrands.mjs";
import * as didico from "@/lib/scrape/didico.mjs";
import * as whiskystore from "@/lib/scrape/whiskystore.mjs";
// nokov ("Ноков и Син"): retired 2026-08-03 (db/053) because the carton
// ("на едро") rate leaked in as the per-bottle price; back 2026-10-22 (db/058)
// with the adapter reading the retail single-bottle price structurally.
import * as nokov from "@/lib/scrape/nokov.mjs";
import * as avanti from "@/lib/scrape/avanti.mjs";
import { buildIndex, findMatches } from "@/lib/scrape/matcher.mjs";
import { listProductDiscounts } from "@/lib/cloudcart";
import { campaignsWithoutPrices, livePromoPrices, promoRows } from "@/lib/promo-prices";
import { getWrongMatchKeys, dismissalKey, MEDI_TREDI_SHOP_ID } from "@/lib/competitors";
import {
  RECENT_PRODUCT_SELECT,
  keepRecentMatch,
  recentProductIds,
  type ProductRecency,
} from "@/lib/product-window";
import { getProductWindowMonths } from "@/lib/product-window-settings";
import { SCRAPE_BUDGET_MS, scrapeDeadline } from "@/lib/cron-budget";

type Adapter = {
  id: string;
  listProducts: () => AsyncGenerator<Record<string, unknown>>;
};

const ADAPTERS: Adapter[] = [
  partydrinks as unknown as Adapter,
  drinkstrade as unknown as Adapter,
  sid as unknown as Adapter,
  whiskeybrands as unknown as Adapter,
  didico as unknown as Adapter,
  whiskystore as unknown as Adapter,
  nokov as unknown as Adapter,
  avanti as unknown as Adapter,
];

export type CronStageResult = {
  stage: "sync" | "scrape" | "match" | "discounts";
  ok: boolean;
  durationMs: number;
  details: Record<string, unknown>;
  error?: string;
};

export type CronRunSummary = {
  ok: boolean;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  stages: CronStageResult[];
};

async function stageSync(): Promise<CronStageResult> {
  const t0 = Date.now();
  let processed = 0;
  let upserted = 0;
  let skipped = 0;
  let error: string | undefined;
  try {
    for await (const ev of runCloudcartSync({})) {
      if (ev.event === "progress") {
        processed = ev.processed;
        upserted = ev.upserted;
        skipped = ev.skipped;
      } else if (ev.event === "done") {
        processed = ev.processed;
        upserted = ev.upserted;
        skipped = ev.skipped;
      } else if (ev.event === "error") {
        error = ev.message;
      }
    }
  } catch (e) {
    error = (e as Error).message;
  }
  return {
    stage: "sync",
    ok: !error,
    durationMs: Date.now() - t0,
    details: { processed, upserted, skipped },
    error,
  };
}

async function upsertRawBatch(rows: unknown[]): Promise<number> {
  const sb = await getSupabaseSystemClient();
  // Dedupe by the (shop_id, url) conflict key: a single page can list the same
  // product twice, and Postgres ON CONFLICT cannot update one row twice in the
  // same command. Keep the last occurrence.
  const byKey = new Map<string, unknown>();
  for (const r of rows) {
    const o = r as { shop_id?: string; url?: string };
    byKey.set(`${o.shop_id}\u0000${o.url}`, r);
  }
  const deduped = [...byKey.values()];
  const { data, error } = await sb.rpc("competitor_products_raw_upsert", {
    p_rows: deduped,
  });
  if (error) throw new Error(`raw_upsert: ${error.message}`);
  return Number(data) || deduped.length;
}

async function scrapeOne(
  adapter: Adapter,
  maxRowsPerShop = 2000,
  deadlineAt = Infinity,
): Promise<{ id: string; scraped: number; upserted: number; cutoff?: boolean; error?: string }> {
  const buffer: Record<string, unknown>[] = [];
  let scraped = 0;
  let upserted = 0;
  let cutoff = false;

  // Hard wall-clock guard: a shop that turns slow or starts 403-crawling
  // (whiskystore, 2026-06-25) must not drag the function past Vercel's 300s
  // kill — that silently froze ALL competitor prices after 2026-06-24. The
  // deadline races the generator's next() itself: a shop yielding NO rows
  // (every page rejected) would otherwise never reach a check inside the loop
  // body. Partial rows are kept; the missing tail keeps yesterday's prices and
  // gets another chance tomorrow.
  const gen = adapter.listProducts();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wall =
    deadlineAt === Infinity
      ? null
      : new Promise<"cutoff">((resolve) => {
          timer = setTimeout(() => resolve("cutoff"), Math.max(0, deadlineAt - Date.now()));
        });

  try {
    for (;;) {
      const next = wall ? await Promise.race([gen.next(), wall]) : await gen.next();
      if (next === "cutoff") {
        cutoff = true;
        void gen.return?.(undefined); // let the generator's finally blocks run
        break;
      }
      if (next.done) break;
      buffer.push(next.value);
      scraped += 1;
      if (scraped >= maxRowsPerShop) break;
      if (buffer.length >= 100) {
        upserted += await upsertRawBatch(buffer.splice(0));
      }
    }
    if (buffer.length > 0) upserted += await upsertRawBatch(buffer);
    return { id: adapter.id, scraped, upserted, ...(cutoff ? { cutoff } : {}) };
  } catch (e) {
    if (buffer.length > 0) {
      try {
        upserted += await upsertRawBatch(buffer);
      } catch {
        // already in error path; preserve original
      }
    }
    return { id: adapter.id, scraped, upserted, error: (e as Error).message };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Scrape budget within one serverless invocation. The parallel scrape gets a
 * hard wall: 200s on its own (the on-demand refresh), or less in the nightly
 * run when the catalog sync before it ran long (see cron-budget.ts) so the
 * match after it always fits Vercel's 300s kill. Shops still running at the
 * wall are cut mid-list (kept partial), never left to blow the whole run.
 */
/**
 * Row cap per shop. The time wall above is what bounds the run, so the cap only
 * stops shops that would otherwise finish early. At 2000 it cut the three big
 * shops (partydrinks, sid, didico: exactly 2000 each and not marked cutoff,
 * nights 14-18 Nov 2026) while nokov kept reading until the wall; their tail
 * prices then aged out of the 7-day window. Shops read in parallel up to the
 * same wall, so a higher cap does not lengthen the run.
 */
const MAX_ROWS_PER_SHOP = 6000;

async function stageScrape(stopAt?: number): Promise<CronStageResult> {
  const t0 = Date.now();
  const deadlineAt = stopAt ?? t0 + SCRAPE_BUDGET_MS;
  const results = await Promise.all(ADAPTERS.map((a) => scrapeOne(a, MAX_ROWS_PER_SHOP, deadlineAt)));
  const totals = results.reduce(
    (acc, r) => {
      acc.scraped += r.scraped;
      acc.upserted += r.upserted;
      if (r.error) acc.errors.push(`${r.id}: ${r.error}`);
      return acc;
    },
    { scraped: 0, upserted: 0, errors: [] as string[] },
  );
  return {
    stage: "scrape",
    ok: totals.errors.length === 0,
    durationMs: Date.now() - t0,
    details: {
      byShop: results,
      totals: { scraped: totals.scraped, upserted: totals.upserted },
      // How long the shops were given. Under 200s = the catalog sync ran long
      // and the scrape was shortened to keep the match inside the run.
      budgetMs: Math.max(0, deadlineAt - t0),
    },
    error: totals.errors.length ? totals.errors.join(" | ") : undefined,
  };
}

type SbProduct = { id: number; name: string } & ProductRecency;
type SbRaw = {
  id: number;
  shop_id: string;
  url: string;
  name: string;
  price: number | null;
  currency: string | null;
  volume_ml: number | null;
  scraped_at: string | null;
  in_stock: boolean | null;
  // For SCRAPED shops this is the CLI matcher's skip-stamp and is IGNORED here
  // (honoring it froze prices — see loadRawForMatch). For the import-fed
  // meditredi rows it is the importer's hand-audited resolution ("Белуга" =
  // Beluga NOBLE is catalog knowledge no fuzzy score can derive) and is TRUSTED.
  matched_product_id: number | null;
};

/** Statutory BGN→EUR rate (fixed by law at euro adoption, 2026-01-01). */
const BGN_PER_EUR = 1.95583;

/**
 * Normalize a raw row's price to EUR. Adapters write EUR since the euro
 * switch, but rows scraped by older code (and stale rows from shops that
 * stopped scraping) are tagged BGN — convert those at match time so
 * competitor_prices is always EUR regardless of when the row was scraped.
 */
function rawPriceEur(r: SbRaw): number | null {
  if (r.price == null) return null;
  if (r.currency === "EUR") return r.price;
  return Math.round((r.price / BGN_PER_EUR) * 100) / 100;
}

async function loadAllProducts(): Promise<SbProduct[]> {
  const sb = await getSupabaseSystemClient();
  const out: SbProduct[] = [];
  const size = 1000;
  let from = 0;
  for (;;) {
    const { data, error } = await sb
      .from("products")
      .select(`id, name, ${RECENT_PRODUCT_SELECT}`)
      .order("id", { ascending: true })
      .range(from, from + size - 1);
    if (error) throw new Error(`load products: ${error.message}`);
    out.push(...(data as SbProduct[]));
    if (!data || data.length < size) break;
    from += size;
  }
  return out;
}

// Load ALL raw competitor rows for rematching — deliberately NOT filtered on
// matched_product_id. That column is a skip-list the MANUAL CLI matcher stamps
// to go faster; the nightly cron is authoritative (competitor_prices is the
// source of truth) and must re-record the current price for EVERY row. Honoring
// Rows scraped within this window are (re)matched and re-recorded. We do NOT
// filter on matched_product_id: that column is a skip-list the MANUAL CLI matcher
// stamps, and honoring it here was a bug — a CLI-stamped row was excluded from
// the rematch forever, so freshly-scraped-but-stamped shops (nokov/avanti) had
// their current prices never re-recorded and silently froze. But we MUST bound
// by scraped_at: a dead shop's stale raw rows (whiskystore, stuck at 2026-06-24
// behind a 403) must not be rematched and stamped with today's scrape_date —
// that would resurrect weeks-old prices as "fresh" forever. The bound matches
// db/026's 7-day competitor_prices_latest window (+1 day of slack).
const MATCH_MAX_AGE_DAYS = 8;

// Меди Трейд (db/053) is fed from a MONTHLY offer file, not a nightly scraper —
// its raw rows stay valid until the next import. 40 days covers a late month;
// beyond that a forgotten import stops resurrecting last month's prices.
const MEDITREDI_MAX_AGE_DAYS = 40;

async function loadRawForMatch(): Promise<SbRaw[]> {
  const sb = await getSupabaseSystemClient();
  const cutoff = new Date(Date.now() - MATCH_MAX_AGE_DAYS * 24 * 3600 * 1000).toISOString();
  const importCutoff = new Date(
    Date.now() - MEDITREDI_MAX_AGE_DAYS * 24 * 3600 * 1000,
  ).toISOString();
  const out: SbRaw[] = [];
  const size = 1000;
  let from = 0;
  for (;;) {
    const { data, error } = await sb
      .from("competitor_products_raw")
      .select("id, shop_id, url, name, price, currency, volume_ml, scraped_at, in_stock, matched_product_id")
      .gte("scraped_at", importCutoff)
      .order("id", { ascending: true })
      .range(from, from + size - 1);
    if (error) throw new Error(`load raw: ${error.message}`);
    // Scraped shops keep the tight 8-day bound (a stale row is a dead-shop
    // signal); only the import-fed meditredi rows use the long window.
    for (const r of data as SbRaw[]) {
      if (r.shop_id === MEDI_TREDI_SHOP_ID || (r.scraped_at ?? "") >= cutoff) {
        out.push(r);
      }
    }
    if (!data || data.length < size) break;
    from += size;
  }
  return out;
}

async function stageMatch(): Promise<CronStageResult> {
  const t0 = Date.now();
  let matched = 0;
  let written = 0;
  let skippedOld = 0;
  let error: string | undefined;
  try {
    // The matcher index is built over the FULL catalog on purpose: if old
    // products were left out, a competitor listing of an old bottle could
    // fuzzy-match a DIFFERENT (recent) product instead. We match against all,
    // then only record prices for products inside the recent window
    // (src/lib/product-window.ts: changed in the window, default 24 months and
    // owner-set in Настройки → Ботове, or in stock).
    const products = await loadAllProducts();
    const recentIds = recentProductIds(products, { months: await getProductWindowMonths() });
    const raw = await loadRawForMatch();
    const index = buildIndex(products);

    const priceRows: Record<string, string>[] = [];
    const sb = await getSupabaseSystemClient();

    // (product, shop) pairs the operator rejected as a wrong match (db/034).
    // Without this guard the nightly cron would re-link them every run (the
    // reject RPC clears matched_product_id, so they re-enter the unmatched
    // set) and keep recreating their competitor_prices rows. Empty before
    // db/034 is applied, so matching is unaffected then.
    const wrongMatch = await getWrongMatchKeys(sb);

    // Build matches purely in memory — one RPC per row would cost
    // ~50-100ms × N rows, blowing the 300s budget. The
    // matched_product_id stamp is only an optimisation for the manual
    // matcher script (lets it skip already-matched rows); the daily
    // cron always rematches the full unmatched set anyway because
    // competitor_prices is the source of truth.
    for (const r of raw) {
      const isMeditredi = r.shop_id === MEDI_TREDI_SHOP_ID;
      // Meditredi names are short trusted cyrillic lines from the offer file
      // ("Бейлис") — one distinctive brand token is legitimate there. The hard
      // guards (volume, age, color, variant) still apply in full.
      const candidates =
        isMeditredi && r.matched_product_id != null
          ? // Importer's hand-audited stamp (base-expression lines like
            // "Белуга" → Beluga Noble) — trust it, don't re-guess nightly.
            [{ productId: r.matched_product_id, confidence: 1 }]
          : findMatches(
              r.name,
              r.volume_ml,
              products,
              index,
              isMeditredi ? { minTokens: 1, minDistinctive: 1, strictColor: true } : {},
            );
      if (candidates.length === 0) continue;
      // Take the best candidate that isn't a rejected wrong match for this shop.
      const best = candidates.find(
        (c) => !wrongMatch.has(dismissalKey(c.productId, r.shop_id)),
      );
      // Old, untouched, sold-out product: matched correctly, but the bots
      // don't process it (no price snapshot, no suggestion), and the offer is
      // NOT re-routed to another product (keepRecentMatch).
      const kept = keepRecentMatch(best, recentIds);
      if (kept.skippedOld) skippedOld += 1;
      const top = kept.match;
      if (!top) continue;
      matched += 1;
      const priceEur = rawPriceEur(r);
      priceRows.push({
        product_id: String(top.productId),
        shop_id: r.shop_id,
        // Record the row's REAL scrape date, not current_date — otherwise a row
        // scraped days ago (e.g. a shop that scrapes on a slower cadence) would
        // be stamped as today's snapshot. competitor_prices_record coalesces a
        // blank back to current_date (db/018). EXCEPTION: meditredi's monthly
        // offer is valid until replaced — stamp TODAY so the reference price
        // stays inside the 7-day latest window all month.
        scrape_date: isMeditredi ? "" : r.scraped_at ? r.scraped_at.slice(0, 10) : "",
        price: priceEur != null ? String(priceEur) : "",
        currency: "EUR",
        url: r.url,
        match_confidence: String(top.confidence),
        raw_name: r.name,
        raw_volume_ml: r.volume_ml != null ? String(r.volume_ml) : "",
        // Carry stock state into competitor_prices so the read layer can exclude
        // out-of-stock offers. Absent/unknown stays in-stock (fail-open).
        in_stock: r.in_stock === false ? "false" : "true",
      });
    }

    // Dedupe by (product, shop): prefer an in-stock offer over an out-of-stock
    // one, and among equals keep the cheapest.
    const byPair = new Map<string, Record<string, string>>();
    for (const row of priceRows) {
      const key = `${row.product_id}|${row.shop_id}`;
      const existing = byPair.get(key);
      if (!existing) { byPair.set(key, row); continue; }
      const rowIn = row.in_stock !== "false";
      const exIn = existing.in_stock !== "false";
      if (rowIn !== exIn) { if (rowIn) byPair.set(key, row); continue; }
      const myPrice = Number(row.price || "Infinity");
      const exPrice = Number(existing.price || "Infinity");
      if (myPrice < exPrice) byPair.set(key, row);
    }
    const deduped = [...byPair.values()];

    for (let i = 0; i < deduped.length; i += 200) {
      const batch = deduped.slice(i, i + 200);
      const { data, error: rpcErr } = await sb.rpc("competitor_prices_record", {
        p_rows: batch,
      });
      if (rpcErr) throw new Error(`prices_record: ${rpcErr.message}`);
      written += Number(data) || batch.length;
    }
  } catch (e) {
    error = (e as Error).message;
  }
  return {
    stage: "match",
    ok: !error,
    durationMs: Date.now() - t0,
    details: { matched, written, skippedOld },
    error,
  };
}

/** Run all three stages. Each stage continues even if a prior had errors —
 *  callers want partial results, not a hard stop.
 *  Optional onStage callback fires after each stage so the route can
 *  write incremental summaries to cron_runs (so a 300s timeout still
 *  leaves us a record of what completed). */
export async function runDailyCron(
  onStage?: (partial: CronRunSummary) => Promise<void>,
): Promise<CronRunSummary> {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const stages: CronStageResult[] = [];

  async function emit() {
    if (!onStage) return;
    try {
      await onStage({
        ok: stages.every((s) => s.ok),
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - t0,
        stages: [...stages],
      });
    } catch {
      // never let an audit-write failure abort the actual work
    }
  }

  stages.push(await stageSync()); await emit();
  // The scrape stops early when the sync ran long, so the match (the step that
  // writes competitor prices) is never the one the 300s kill cuts off.
  stages.push(await stageScrape(scrapeDeadline(t0, Date.now()))); await emit();
  stages.push(await stageMatch()); await emit();

  return {
    ok: stages.every((s) => s.ok),
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    stages,
  };
}

/**
 * Promo prices, read from the shop's own promo list (see lib/promo-prices.ts).
 * The product endpoints (stage 1) report only the regular price, so promos need
 * this separate read. Records the promo price into products.discount_price and
 * clears the ones the shop has ended. A handful of API calls, idempotent.
 *
 * Until 2026-12-03 this swept the drinkbring.com category pages instead, which
 * Cloudflare hides from datacenter IPs; that version ran on a home PC.
 */
async function stageDiscounts(): Promise<CronStageResult> {
  const t0 = Date.now();
  let seen = 0;
  let discounted = 0;
  let updated = 0;
  let cleared = 0;
  let error: string | undefined;
  try {
    const { entries, campaigns } = await listProductDiscounts();
    seen = entries.length;
    // Ended promos stay in this list, so an empty answer is a fault, not "no
    // promos": stop before it clears every stored price.
    if (seen === 0) throw new Error("shop promo list came back empty");
    const live = livePromoPrices(entries);
    discounted = live.size;
    const unpriced = campaignsWithoutPrices(campaigns, entries);
    const sb = await getSupabaseSystemClient();
    const stored: number[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error: readErr } = await sb
        .from("products")
        .select("cloudcart_id")
        .not("discount_price", "is", null)
        .order("id", { ascending: true })
        .range(from, from + 999);
      if (readErr) throw new Error(`read stored promos: ${readErr.message}`);
      for (const r of (data ?? []) as Array<{ cloudcart_id: number | null }>) {
        if (r.cloudcart_id != null) stored.push(Number(r.cloudcart_id));
      }
      if (!data || data.length < 1000) break;
    }
    const rows = promoRows(live, stored, unpriced.length === 0);
    cleared = rows.filter((r) => r.discount_price == null).length;
    for (let i = 0; i < rows.length; i += 500) {
      const batch = rows.slice(i, i + 500);
      const { data, error: rpcErr } = await sb.rpc("products_discounts_record", {
        p_rows: batch,
      });
      if (rpcErr) throw new Error(`discounts_record: ${rpcErr.message}`);
      updated += Number(data) || 0;
    }
    // The priced promos above are saved, but the list is not complete: say so
    // instead of logging a green run.
    if (unpriced.length > 0) error = `promo campaigns without product prices: ${unpriced.join(", ")}`;
  } catch (e) {
    error = (e as Error).message;
  }
  return {
    stage: "discounts",
    ok: !error,
    durationMs: Date.now() - t0,
    details: { seen, discounted, cleared, updated },
    error,
  };
}

/** Run just the storefront discount sweep (its own cron entry point). */
export async function runDiscountSync(): Promise<CronRunSummary> {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const stage = await stageDiscounts();
  return {
    ok: stage.ok,
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    stages: [stage],
  };
}

/**
 * Competitor-only refresh: re-scrape the working shops and re-match, skipping
 * the CloudCart catalog pull (stage 1). This is what the on-demand "Обнови"
 * button on /competitors triggers — it wants fresh competitor prices, not a
 * full catalog resync. Runs the exact same two stages as the nightly cron, so
 * the outcome is identical to a nightly run minus the catalog sync, and fits
 * the same 300s budget comfortably (the two stages are ~2-3 min combined).
 */
export async function runCompetitorRefresh(): Promise<CronRunSummary> {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const stages: CronStageResult[] = [];
  stages.push(await stageScrape());
  stages.push(await stageMatch());
  return {
    ok: stages.every((s) => s.ok),
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    stages,
  };
}
