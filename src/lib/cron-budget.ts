/**
 * Time budget of the nightly run (catalog sync → competitor scrape → match).
 *
 * The whole run is one serverless call that Vercel kills at 300 s. The match
 * step runs last and is the only one that writes competitor prices, so the
 * scrape before it must stop in time whatever the catalog step took.
 *
 * It used to get a fixed 200 s counted from the END of the catalog step. That
 * fits only while the catalog step takes about 50 s. On 12 and 13 Nov 2026 it
 * took 111 s and 123 s: the run was killed during the scrape, the match never
 * ran, and no competitor prices were written (the run still showed as "ok"
 * with only its first step).
 */

/** Vercel kills the function at this point (maxDuration in the cron route). */
export const RUN_LIMIT_MS = 300_000;

/** The scrape's own cap: no shop is read for longer than this. */
export const SCRAPE_BUDGET_MS = 200_000;

/** Kept free after the scrape: the match (4-35 s), the audit writes around it
 *  and the time the route spent before the run started. */
export const MATCH_RESERVE_MS = 50_000;

/**
 * When the competitor scrape must stop: after its own cap, or early enough to
 * leave the match reserve before the kill, whichever comes first. A deadline
 * at or before `now` means there is no scrape time left; every shop is cut at
 * once and the match still runs over the rows already in the database.
 */
export function scrapeDeadline(runStartedAt: number, now: number): number {
  return Math.min(now + SCRAPE_BUDGET_MS, runStartedAt + RUN_LIMIT_MS - MATCH_RESERVE_MS);
}
