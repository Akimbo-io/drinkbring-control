/**
 * Competitor shops that refuse Vercel, read from a HOME PC by Windows Task Scheduler.
 *
 * Why: since 2026-07-10 whiskystore.bg answers 403 Forbidden to every category
 * page requested from Vercel's datacenter IPs (the sitemap still loads), so the
 * nightly sweep timed out with 0 rows and its prices froze. A home connection
 * gets every page. This script only SCRAPES: it saves the raw rows with
 * competitor_products_raw_upsert (scraped_at = now), exactly as the cron's
 * scrape stage does. The cloud sync-all that runs after it (05:00 Sofia) matches
 * every raw row of the last 8 days, so these rows are matched and priced there.
 *
 *   node scripts/competitor-home.mjs          real run (saves raw rows)
 *   node scripts/competitor-home.mjs --dry    scrape only, writes nothing
 *
 * Read-only towards the competitor and our shop. Reads Supabase settings from the
 * repo's .env. Exit code 0 = ok, 1 = failed. One line per shop per run is appended
 * to %LOCALAPPDATA%\drinkbring-jobs\competitor-home.log.
 *
 * The scheduled task "DrinkBring promo prices" runs a COPY of this file from
 * %LOCALAPPDATA%\drinkbring-jobs (after the promo sweep) with DRINKBRING_REPO set to
 * the checkout, so switching branches in the repo can never make the run vanish.
 * After changing this file, copy it there.
 */
import { readFileSync, appendFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = process.env.DRINKBRING_REPO || join(dirname(fileURLToPath(import.meta.url)), "..");
const DRY = process.argv.includes("--dry");
const SHOPS = ["whiskystore"]; // adapters in src/lib/scrape/ that Vercel cannot reach
const BUDGET_MS = 10 * 60_000; // per shop; the task itself stops at 15 min
const MAX_ROWS = 6000;
const BATCH = 100;

const env = Object.fromEntries(
  readFileSync(join(ROOT, ".env"), "utf8")
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_][A-Z0-9_]*=/.test(l))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, "")];
    }),
);

const logDir = join(process.env.LOCALAPPDATA || ROOT, "drinkbring-jobs");
function logLine(text) {
  const line = `${new Date().toISOString()} ${text}`;
  console.log(line);
  try {
    mkdirSync(logDir, { recursive: true });
    appendFileSync(join(logDir, "competitor-home.log"), line + "\n");
  } catch {
    /* logging must not fail the run */
  }
}

const { createClient } = createRequire(join(ROOT, "package.json"))("@supabase/supabase-js");
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

/** Same dedupe as the cron's upsertRawBatch: one row per (shop_id, url). */
async function save(rows) {
  const byKey = new Map(rows.map((r) => [`${r.shop_id}\u0000${r.url}`, r]));
  const { data, error } = await sb.rpc("competitor_products_raw_upsert", { p_rows: [...byKey.values()] });
  if (error) throw new Error(`raw_upsert: ${error.message}`);
  return Number(data) || byKey.size;
}

let failed = false;
for (const id of SHOPS) {
  const t0 = Date.now();
  let scraped = 0;
  let saved = 0;
  let cutoff = false;
  const buffer = [];
  try {
    const adapter = await import(pathToFileURL(join(ROOT, `src/lib/scrape/${id}.mjs`)).href);
    // Race every next() against the deadline, like the cron's scrapeOne: a page
    // that stalls on a dropping home connection must not hold the task past its limit.
    const gen = adapter.listProducts();
    let timer;
    const wall = new Promise((resolve) => {
      timer = setTimeout(() => resolve("cutoff"), BUDGET_MS);
    });
    try {
      for (;;) {
        const next = await Promise.race([gen.next(), wall]);
        if (next === "cutoff") {
          cutoff = true;
          void gen.return?.(undefined);
          break;
        }
        if (next.done) break;
        buffer.push(next.value);
        scraped += 1;
        if (!DRY && buffer.length >= BATCH) saved += await save(buffer.splice(0));
        if (DRY && buffer.length >= BATCH) buffer.length = 0;
        if (scraped >= MAX_ROWS) break;
      }
    } finally {
      clearTimeout(timer);
    }
    if (!DRY && buffer.length) saved += await save(buffer.splice(0));
    // A shop that yields nothing is a failure: it is the silent mode this job exists to end.
    if (scraped === 0) failed = true;
    logLine(
      `${id}: ${DRY ? "DRY " : ""}${scraped === 0 ? "FAILED, 0 products" : "ok"} | scraped ${scraped} | saved ${saved}` +
        `${cutoff ? " | stopped at the time limit" : ""} | ${Math.round((Date.now() - t0) / 1000)} s`,
    );
  } catch (e) {
    failed = true;
    logLine(`${id}: FAILED after ${scraped} products (${saved} saved): ${e.message}`);
  }
}
process.exit(failed ? 1 : 0);
