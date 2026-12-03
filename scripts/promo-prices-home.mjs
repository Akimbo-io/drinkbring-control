/**
 * Nightly promo-price sweep, run from a HOME PC by Windows Task Scheduler.
 *
 * Why it runs here and not on Vercel: Cloudflare in front of drinkbring.com
 * serves datacenter IPs a page WITHOUT the embedded price JSON. The cloud cron
 * (/api/cron/sync-discounts, pg_cron 'drinkbring-discount-sync') therefore read
 * 0 products every night once the reader proxy's credit ran out (402). A home
 * connection gets the full page: a run on 2026-11-21 saw 755 products in 60 s.
 *
 * Does the same work as the cloud route: sweep every category, record the
 * prices (products_discounts_record), write a cron_runs row and the
 * „Обновяване на промоционални цени" row in the Дневник.
 *
 *   node scripts/promo-prices-home.mjs          real run (writes prices)
 *   node scripts/promo-prices-home.mjs --dry    sweep only, writes nothing
 *
 * Reads Supabase settings from the repo's .env. Exit code 0 = ok, 1 = failed.
 * One line per run is appended to %LOCALAPPDATA%\drinkbring-jobs\promo-prices.log.
 *
 * The scheduled task runs a COPY of this file from %LOCALAPPDATA%\drinkbring-jobs
 * with DRINKBRING_REPO set to the checkout, so switching branches in the repo
 * can never make the nightly run vanish. After changing this file, copy it there.
 */
import { readFileSync, appendFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = process.env.DRINKBRING_REPO || join(dirname(fileURLToPath(import.meta.url)), "..");
const DRY = process.argv.includes("--dry");
const BUDGET_MS = 240_000;

// The scraper decides direct-vs-proxy when it is imported: force direct.
delete process.env.VERCEL;
process.env.STOREFRONT_FETCH = "direct";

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
    appendFileSync(join(logDir, "promo-prices.log"), line + "\n");
  } catch {
    /* logging must not fail the run */
  }
}

const { collectDiscounts } = await import(
  pathToFileURL(join(ROOT, "src/lib/scrape/drinkbring-discounts.mjs")).href
);
const { createClient } = createRequire(join(ROOT, "package.json"))("@supabase/supabase-js");

const startedAt = new Date().toISOString();
const t0 = Date.now();
let seen = 0, discounted = 0, updated = 0, cutoff = false, error;

const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

try {
  const rows = await collectDiscounts({
    deadlineAt: t0 + BUDGET_MS,
    onCutoff: () => {
      cutoff = true;
    },
  });
  seen = rows.length;
  discounted = rows.filter((r) => r.discount_price != null).length;
  if (!DRY) {
    for (let i = 0; i < rows.length; i += 500) {
      const { data, error: rpcErr } = await sb.rpc("products_discounts_record", {
        p_rows: rows.slice(i, i + 500),
      });
      if (rpcErr) throw new Error(`discounts_record: ${rpcErr.message}`);
      updated += Number(data) || 0;
    }
  }
} catch (e) {
  error = e.message;
}
// Same rule as the cloud route: a sweep that parsed nothing is a failure.
if (!error && seen === 0) error = "storefront sweep returned 0 products (blocked?)";

const durationMs = Date.now() - t0;
const details = { seen, discounted, updated, ...(cutoff ? { cutoff: true } : {}) };
logLine(`${DRY ? "DRY " : ""}${error ? "FAILED" : "ok"} ${JSON.stringify(details)} ${durationMs}ms${error ? " " + error : ""}`);

if (!DRY) {
  const summary = {
    ok: !error,
    source: "home-pc",
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs,
    stages: [{ stage: "discounts", ok: !error, durationMs, details, ...(error ? { error } : {}) }],
  };
  let runId = null;
  const run = await sb.rpc("cron_run_log", {
    p_started_at: summary.startedAt,
    p_finished_at: summary.finishedAt,
    p_duration_ms: durationMs,
    p_ok: summary.ok,
    p_summary: summary,
  });
  if (run.error) logLine(`cron_run_log failed: ${run.error.message}`);
  else runId = run.data != null ? Number(run.data) : null;

  const act = await sb.rpc("activity_log", {
    p_action: "catalog.resync",
    p_entity_type: "system",
    p_entity_id: null,
    p_entity_label: null,
    p_url: null,
    p_summary: "Обновяване на промоционални цени",
    p_before: null,
    p_after: null,
    p_mode: null,
    p_status: error ? "failed" : "done",
    p_metadata: { run_id: runId, duration_ms: durationMs, source: "home-pc" },
  });
  if (act.error) logLine(`activity_log failed: ${act.error.message}`);
}

process.exit(error ? 1 : 0);
