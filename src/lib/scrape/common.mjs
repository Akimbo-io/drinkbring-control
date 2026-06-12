/**
 * Shared utilities for competitor scraping.
 *
 * - fetchHtml(url, opts):    rate-limited (per-host) HTML fetch with retries
 * - parsePriceEur(text):     extract a price in EUR from any string
 * - parseVolumeMl(name):     extract a volume from a product title
 * - parseAbv(name):          extract %ABV from a product title
 * - chunked(arr, size):      array chunker for batch upserts
 *
 * Each adapter exports:
 *   - id:                  matches competitor_shops.id
 *   - listProductUrls():   async iterator yielding product entries
 *
 * Per-host requests are paced at ~1.5s by default to stay polite. Override
 * with the `paceMs` field on the adapter export.
 */
import process from "node:process";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// 600ms = ~1.6 req/sec/host. Still well within polite-scraper convention
// (most CDNs/origin servers handle 5+ req/sec without complaint). At this
// pace sid's full 80-page sweep takes ~75s; drinkstrade's 108 pages ~95s.
// Combined with sync (30s) and match (30s), the cron orchestrator fits
// comfortably under Vercel's 300s Hobby cap.
const DEFAULT_PACE_MS = 600;
const lastHitAt = new Map(); // host → epoch ms

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

export async function fetchHtml(url, opts = {}) {
  const host = new URL(url).host;
  const pace = opts.paceMs ?? DEFAULT_PACE_MS;
  const since = Date.now() - (lastHitAt.get(host) ?? 0);
  if (since < pace) await sleep(pace - since);

  const headers = {
    "User-Agent": UA,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "bg-BG,bg;q=0.9,en;q=0.8",
    "Cache-Control": "no-cache",
    ...(opts.headers ?? {}),
  };

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const ctrl = new AbortController();
      const timeout = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 20_000);
      const res = await fetch(url, { headers, signal: ctrl.signal, redirect: "follow" });
      clearTimeout(timeout);
      lastHitAt.set(host, Date.now());
      if (res.status >= 500 && attempt < 3) {
        await sleep(2_000 * attempt);
        continue;
      }
      if (!res.ok) {
        throw new Error(`${res.status} ${res.statusText} on ${url}`);
      }
      return await res.text();
    } catch (e) {
      if (attempt === 3) throw e;
      await sleep(2_000 * attempt);
    }
  }
  throw new Error("unreachable");
}

/** Statutory BGN→EUR conversion rate (fixed by law at euro adoption). */
export const BGN_PER_EUR = 1.95583;

/**
 * Pull a price out of a text fragment, normalized to EUR. Handles:
 *   "26,06 € /50,97 лв.", "€61.78 (120.82лв.)", "120.82лв.", "120 лв"
 * Returns the EUR value as a number, or null.
 *
 * Bulgaria adopted the euro 2026-01-01; shops dual-display by law. The €
 * figure is the shop's canonical price (the лв one is derived), so prefer
 * it; with лв-only text convert at the statutory rate. Our catalog
 * (CloudCart) operates in EUR, so everything downstream compares in EUR.
 */
export function parsePriceEur(text) {
  if (!text) return null;
  // € either side of the number: "€61.78" or "26,06 €"
  const eurMatch =
    text.match(/€\s*(\d{1,3}(?:[  .,]\d{3})*[.,]\d{1,2}|\d+)/) ??
    text.match(/(\d{1,3}(?:[  .,]\d{3})*[.,]\d{1,2}|\d+)\s*€/);
  if (eurMatch) {
    const cleaned = eurMatch[1].replace(/[  .](?=\d{3})/g, "").replace(",", ".");
    const n = Number(cleaned);
    if (Number.isFinite(n) && n > 0) return Math.round(n * 100) / 100;
  }
  // лв-only fallback → convert at the statutory rate
  const bgnMatch = text.match(/(\d{1,3}(?:[  .,]\d{3})*[.,]\d{1,2}|\d+)\s*лв/i);
  if (bgnMatch) {
    const cleaned = bgnMatch[1].replace(/[  .](?=\d{3})/g, "").replace(",", ".");
    const n = Number(cleaned);
    if (Number.isFinite(n) && n > 0) return Math.round((n / BGN_PER_EUR) * 100) / 100;
  }
  return null;
}

/**
 * Volume extractor. Handles:
 *   "700ml" / "700 мл"     → 700
 *   "1l" / "1 L" / "1.5L"  → 1000 / 1500
 *   "0.7 л" / "1.00л."     → 700 / 1000   (cyrillic ел — drinkstrade, sid)
 *   "1,75 л"               → 1750         (Bulgarian decimal comma)
 *
 * JS ASCII \b doesn't fire around cyrillic letters, so we use explicit
 * lookaheads instead. The matcher has its own parser kept in sync.
 */
export function parseVolumeMl(name) {
  if (!name) return null;
  // ml / мл — 2-4 digit (50, 100, 700, etc.)
  const ml = name.match(/(\d{2,4})\s*(?:ml|мл)(?=\s|$|\.|,|\)|;|%)/i);
  if (ml) {
    const n = Number(ml[1].replace(",", "."));
    if (Number.isFinite(n) && n > 0) return Math.round(n);
  }
  // l / л — must be a small number (0.05, 0.7, 1, 1.5, 1.75, 4.5, etc.)
  const l = name.match(/(\d{1,2}(?:[.,]\d{1,3})?)\s*[lл]\.?(?=\s|$|\.|,|\)|;)/i);
  if (l) {
    const n = Number(l[1].replace(",", "."));
    if (Number.isFinite(n) && n > 0 && n < 10) return Math.round(n * 1000);
  }
  return null;
}

/** "... 700ml 46%" → 46 */
export function parseAbv(name) {
  if (!name) return null;
  const m = name.match(/(\d{1,2}(?:[.,]\d)?)\s*%/);
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  return Number.isFinite(n) && n > 0 && n <= 80 ? n : null;
}

export function* chunked(arr, size) {
  for (let i = 0; i < arr.length; i += size) yield arr.slice(i, i + size);
}

export function log(...a) {
  console.error(new Date().toISOString().slice(11, 19), ...a);
}

export { sleep, UA };

export function envOrDie(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`✗ missing ${name} in env`);
    process.exit(1);
  }
  return v;
}
