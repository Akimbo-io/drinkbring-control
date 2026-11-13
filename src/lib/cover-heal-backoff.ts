/**
 * State for the blog-cover-heal cron, read from its own log (cron_runs), so no
 * new table is needed:
 *   - IN-FLIGHT jobs: kie renders run longer than one request, so a run submits
 *     the hero + cover and logs summary.healed = { id, pending: true, job }; the
 *     next run (15 min later) polls that job instead of submitting again, and
 *     finishes it when kie is done. A job older than HEAL_JOB_MAX_AGE_MS counts
 *     as a failure.
 *   - BACKOFF for failures, below.
 *
 * Backoff for the blog-cover-heal cron (every ~15 min), so a draft whose cover
 * keeps failing (kie.ai out of credit, a reference photo kie can't fetch, a bad
 * key) is NOT retried 96 times a day, burning a paid render each time.
 *
 * Rules per draft, read from the failed heal attempts already logged in
 * cron_runs (summary.healed = { id, ok: false, ... }), so no new table:
 *   - after a failure, wait COVER_HEAL_COOLDOWN_MS before the next try;
 *   - at most COVER_HEAL_MAX_FAILS_PER_DAY failed tries in any 24h window.
 * A draft in backoff is skipped and the next coverless draft gets its turn.
 * Worst case: 3 attempts per draft per day instead of 96. The „Заглавно
 * изображение" button on the blog card is not limited by this.
 *
 * Pure (no I/O), unit-tested in scripts/_image-ai-provider.test.mts.
 */

export const COVER_HEAL_COOLDOWN_MS = 60 * 60_000;
export const COVER_HEAL_MAX_FAILS_PER_DAY = 3;
export const COVER_HEAL_WINDOW_MS = 24 * 60 * 60_000;

/** An in-flight kie job older than this is given up on (counts as a failure). */
export const HEAL_JOB_MAX_AGE_MS = 45 * 60_000;

export type HealFailure = { postId: number; at: number };

/** One cron_runs row, selected as `started_at, healed:summary->healed`. */
export type HealRow = { started_at: string; healed: unknown };

type Healed = { id?: unknown; ok?: unknown; pending?: unknown; job?: unknown };

/** Failed heal attempts out of cron_runs rows (any stage that logs `healed`). */
export function failuresFromCronRuns(rows: HealRow[]): HealFailure[] {
  const out: HealFailure[] = [];
  for (const r of rows) {
    const healed = r.healed as Healed | null;
    const id = Number(healed?.id);
    const at = Date.parse(r.started_at);
    if (healed && healed.ok === false && Number.isFinite(id) && Number.isFinite(at)) {
      out.push({ postId: id, at });
    }
  }
  return out;
}

/** True when this draft must wait (recent failure, or too many today). */
export function coverHealBlocked(failTimes: number[], now: number): boolean {
  const recent = failTimes.filter((t) => now - t < COVER_HEAL_WINDOW_MS);
  if (recent.length >= COVER_HEAL_MAX_FAILS_PER_DAY) return true;
  const last = recent.length ? Math.max(...recent) : null;
  return last != null && now - last < COVER_HEAL_COOLDOWN_MS;
}

/** The oldest draft (input order) not in backoff, and how many are waiting. */
export function pickHealCandidate<T extends { id: number }>(
  drafts: T[],
  failures: HealFailure[],
  now: number,
): { pick: T | null; waiting: number } {
  let waiting = 0;
  for (const d of drafts) {
    const times = failures.filter((f) => f.postId === d.id).map((f) => f.at);
    if (coverHealBlocked(times, now)) {
      waiting += 1;
      continue;
    }
    return { pick: d, waiting };
  }
  return { pick: null, waiting };
}

/**
 * Drafts whose MOST RECENT heal row is still pending: draft id → job token.
 * A later finished/failed row for the same draft clears it.
 */
export function inflightJobs(rows: HealRow[]): Map<number, string> {
  const latest = new Map<number, { at: number; healed: Healed }>();
  for (const r of rows) {
    const healed = r.healed as Healed | null;
    const id = Number(healed?.id);
    const at = Date.parse(r.started_at);
    if (!healed || !Number.isFinite(id) || !Number.isFinite(at)) continue;
    const prev = latest.get(id);
    if (!prev || at >= prev.at) latest.set(id, { at, healed });
  }
  const out = new Map<number, string>();
  for (const [id, { healed }] of latest) {
    if (healed.pending === true && typeof healed.job === "string" && healed.job) out.set(id, healed.job);
  }
  return out;
}
