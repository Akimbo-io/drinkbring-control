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
 */
import { runCloudcartSync } from "@/lib/cloudcart-sync";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import * as partydrinks from "@/lib/scrape/partydrinks.mjs";
import * as drinkstrade from "@/lib/scrape/drinkstrade.mjs";
import * as sid from "@/lib/scrape/sid-shop.mjs";
import * as whiskeybrands from "@/lib/scrape/whiskeybrands.mjs";
import * as didico from "@/lib/scrape/didico.mjs";
import * as whiskystore from "@/lib/scrape/whiskystore.mjs";
import * as nokov from "@/lib/scrape/nokov.mjs";
import * as avanti from "@/lib/scrape/avanti.mjs";
import { buildIndex, findMatches } from "@/lib/scrape/matcher.mjs";
import { collectDiscounts } from "@/lib/scrape/drinkbring-discounts.mjs";
import { getWrongMatchKeys, dismissalKey } from "@/lib/competitors";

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
  const sb = await getSupabaseServerClient();
  const { data, error } = await sb.rpc("competitor_products_raw_upsert", {
    p_rows: rows,
  });
  if (error) throw new Error(`raw_upsert: ${error.message}`);
  return Number(data) || rows.length;
}

async function scrapeOne(
  adapter: Adapter,
  maxRowsPerShop = 2000,
): Promise<{ id: string; scraped: number; upserted: number; error?: string }> {
  const buffer: Record<string, unknown>[] = [];
  let scraped = 0;
  let upserted = 0;
  try {
    for await (const row of adapter.listProducts()) {
      buffer.push(row);
      scraped += 1;
      if (scraped >= maxRowsPerShop) break;
      if (buffer.length >= 100) {
        upserted += await upsertRawBatch(buffer.splice(0));
      }
    }
    if (buffer.length > 0) upserted += await upsertRawBatch(buffer);
    return { id: adapter.id, scraped, upserted };
  } catch (e) {
    if (buffer.length > 0) {
      try {
        upserted += await upsertRawBatch(buffer);
      } catch {
        // already in error path; preserve original
      }
    }
    return { id: adapter.id, scraped, upserted, error: (e as Error).message };
  }
}

async function stageScrape(): Promise<CronStageResult> {
  const t0 = Date.now();
  const results = await Promise.all(ADAPTERS.map((a) => scrapeOne(a)));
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
    details: { byShop: results, totals: { scraped: totals.scraped, upserted: totals.upserted } },
    error: totals.errors.length ? totals.errors.join(" | ") : undefined,
  };
}

type SbProduct = { id: number; name: string };
type SbRaw = {
  id: number;
  shop_id: string;
  url: string;
  name: string;
  price: number | null;
  currency: string | null;
  volume_ml: number | null;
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
  const sb = await getSupabaseServerClient();
  const out: SbProduct[] = [];
  const size = 1000;
  let from = 0;
  for (;;) {
    const { data, error } = await sb
      .from("products")
      .select("id, name")
      .order("id", { ascending: true })
      .range(from, from + size - 1);
    if (error) throw new Error(`load products: ${error.message}`);
    out.push(...(data as SbProduct[]));
    if (!data || data.length < size) break;
    from += size;
  }
  return out;
}

async function loadUnmatchedRaw(): Promise<SbRaw[]> {
  const sb = await getSupabaseServerClient();
  const out: SbRaw[] = [];
  const size = 1000;
  let from = 0;
  for (;;) {
    const { data, error } = await sb
      .from("competitor_products_raw")
      .select("id, shop_id, url, name, price, currency, volume_ml")
      .is("matched_product_id", null)
      .order("id", { ascending: true })
      .range(from, from + size - 1);
    if (error) throw new Error(`load raw: ${error.message}`);
    out.push(...(data as SbRaw[]));
    if (!data || data.length < size) break;
    from += size;
  }
  return out;
}

async function stageMatch(): Promise<CronStageResult> {
  const t0 = Date.now();
  let matched = 0;
  let written = 0;
  let error: string | undefined;
  try {
    const products = await loadAllProducts();
    const raw = await loadUnmatchedRaw();
    const index = buildIndex(products);

    const priceRows: Record<string, string>[] = [];
    const sb = await getSupabaseServerClient();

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
      const candidates = findMatches(r.name, r.volume_ml, products, index);
      if (candidates.length === 0) continue;
      // Take the best candidate that isn't a rejected wrong match for this shop.
      const top = candidates.find(
        (c) => !wrongMatch.has(dismissalKey(c.productId, r.shop_id)),
      );
      if (!top) continue;
      matched += 1;
      const priceEur = rawPriceEur(r);
      priceRows.push({
        product_id: String(top.productId),
        shop_id: r.shop_id,
        price: priceEur != null ? String(priceEur) : "",
        currency: "EUR",
        url: r.url,
        match_confidence: String(top.confidence),
        raw_name: r.name,
        raw_volume_ml: r.volume_ml != null ? String(r.volume_ml) : "",
      });
    }

    // Dedupe by (product, shop) — keep cheapest
    const byPair = new Map<string, Record<string, string>>();
    for (const row of priceRows) {
      const key = `${row.product_id}|${row.shop_id}`;
      const existing = byPair.get(key);
      const myPrice = Number(row.price || "Infinity");
      const exPrice = existing ? Number(existing.price || "Infinity") : Infinity;
      if (!existing || myPrice < exPrice) byPair.set(key, row);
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
    details: { matched, written },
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
  stages.push(await stageScrape()); await emit();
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
 * Storefront discount sweep. CloudCart applies catalog promotions on the
 * storefront only, so the admin API (stage 1) reports the regular price even
 * when a product is discounted. We read drinkbring.com category pages — each
 * embeds {id, price, discount_price} per product — and record the effective
 * price into products.discount_price (null clears a lapsed promotion).
 *
 * Runs as its OWN cron (paginated sweep is ~2-3 min, too heavy to ride the
 * nightly sync+scrape+match inside one 300s function). Idempotent.
 */
async function stageDiscounts(): Promise<CronStageResult> {
  const t0 = Date.now();
  let seen = 0;
  let discounted = 0;
  let updated = 0;
  let error: string | undefined;
  try {
    const rows = await collectDiscounts();
    seen = rows.length;
    discounted = rows.filter((r) => r.discount_price != null).length;
    const sb = await getSupabaseServerClient();
    for (let i = 0; i < rows.length; i += 500) {
      const batch = rows.slice(i, i + 500);
      const { data, error: rpcErr } = await sb.rpc("products_discounts_record", {
        p_rows: batch,
      });
      if (rpcErr) throw new Error(`discounts_record: ${rpcErr.message}`);
      updated += Number(data) || 0;
    }
  } catch (e) {
    error = (e as Error).message;
  }
  return {
    stage: "discounts",
    ok: !error,
    durationMs: Date.now() - t0,
    details: { seen, discounted, updated },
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
