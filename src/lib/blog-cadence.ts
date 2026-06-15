/**
 * Live publishing-cadence logic for the /blog "График" panel.
 *
 * Pure functions only — no I/O. Feed it the list of published_at timestamps
 * (from getPublishedTimeline) plus "now", get back a status the panel renders.
 *
 * The thresholds encode the SEO research the panel is meant to enforce:
 *  - Sweet spot for a growing site is ~1–4 posts/week; 2/week is a sound,
 *    sustainable target on a NEW domain, rising to ~3–5/week once it has trust.
 *  - Consistency beats volume: a steady rhythm makes Google crawl + index
 *    faster, so a long quiet gap is the real danger — going silent reads as
 *    ranking vulnerability. Hence maxGapDays.
 *  - Too many at once also hurts (thin content, quality dilution, keyword
 *    cannibalization); daily ≠ better. Hence a per-phase ceiling.
 */

export type CadencePhase = "not_started" | "ramp" | "growth";
export type CadenceState = "not_started" | "on_track" | "behind" | "late" | "over";
export type CadenceTone = "neutral" | "success" | "warning" | "danger";

/** One rolling 7-day window of publish volume, for the mini bar chart. */
export type WeekBucket = { label: string; count: number };

export type Cadence = {
  totalPublished: number;
  state: CadenceState;
  tone: CadenceTone;
  phase: CadencePhase;
  /** Bulgarian phase label incl. progress to the next ceiling (panel badge). */
  phaseLabel: string;
  /** 1-based calendar weeks since the first publish (blog age; 0 before start). */
  weekIndex: number;
  /**
   * Distinct weeks since the first post in which we actually published ≥1
   * article. THIS earns the higher ceiling — not the calendar — so a quiet
   * stretch can't promote a barely-posted blog to the growth phase.
   */
  activeWeeks: number;
  targetPerWeek: number;
  ceilingPerWeek: number;
  /** Posts published in the trailing 7 / 30 days. */
  last7: number;
  last30: number;
  /** Whole days since the most recent publish (null before any publish). */
  daysSinceLast: number | null;
  lastPublishedISO: string | null;
  firstPublishedISO: string | null;
  /** Trailing weekly volume, oldest → newest, for the sparkline. */
  weekly: WeekBucket[];
  headline: string;
  detail: string;
};

const DAY = 86_400_000;
const WEEK = 7 * DAY;

export const CADENCE_CONFIG = {
  /** Weeks 1–12 are the "new domain" ramp; week 13+ is the growth phase. */
  rampWeeks: 12,
  ramp: { targetPerWeek: 2, ceilingPerWeek: 3 },
  growth: { targetPerWeek: 3, ceilingPerWeek: 5 },
  /** More days than this since the last post = the rhythm is breaking. */
  maxGapDays: 7,
  /** Under target AND this many days idle = falling behind pace. */
  graceGapDays: 4,
  /** How many trailing weeks the sparkline shows. */
  sparkWeeks: 8,
} as const;

function buildWeekly(times: number[], nowMs: number): WeekBucket[] {
  const out: WeekBucket[] = [];
  for (let i = CADENCE_CONFIG.sparkWeeks - 1; i >= 0; i--) {
    const end = nowMs - i * WEEK;
    const start = end - WEEK;
    const count = times.filter((t) => t > start && t <= end).length;
    // -1 = the week ending today, -8 = eight weeks ago.
    out.push({ label: i === 0 ? "тази седмица" : `преди ${i} седм.`, count });
  }
  return out;
}

/**
 * Turn raw publish timestamps into the cadence status the panel renders.
 * Robust to bad/empty input: unparseable or future-dated stamps are dropped,
 * an empty list yields the "not started" state.
 */
export function computeCadence(publishedAt: string[], now: Date): Cadence {
  const nowMs = now.getTime();
  const cfg = CADENCE_CONFIG;

  const times = publishedAt
    .map((s) => new Date(s).getTime())
    .filter((t) => Number.isFinite(t) && t <= nowMs)
    .sort((a, b) => a - b);

  const total = times.length;
  const weekly = buildWeekly(times, nowMs);

  if (total === 0) {
    return {
      totalPublished: 0,
      state: "not_started",
      tone: "neutral",
      phase: "not_started",
      phaseLabel: "Нов домейн",
      weekIndex: 0,
      activeWeeks: 0,
      targetPerWeek: cfg.ramp.targetPerWeek,
      ceilingPerWeek: cfg.ramp.ceilingPerWeek,
      last7: 0,
      last30: 0,
      daysSinceLast: null,
      lastPublishedISO: null,
      firstPublishedISO: null,
      weekly,
      headline: "Още не е стартиран",
      detail: `Публикувай първата статия, за да тръгне часовникът. Цел за нов домейн: ${cfg.ramp.targetPerWeek} статии/седмица.`,
    };
  }

  const firstMs = times[0];
  const lastMs = times[total - 1];
  // Blog age in weeks (1-based) — purely how long ago the first post went out.
  const weekIndex = Math.floor((nowMs - firstMs) / WEEK) + 1;
  // Weeks we've ACTUALLY posted: distinct 7-day buckets since the first post
  // that contain ≥1 publish. This — not the calendar — earns the higher ceiling,
  // so a quiet stretch keeps a barely-posted blog in the ramp phase.
  const activeWeeks = new Set(
    times.map((t) => Math.floor((t - firstMs) / WEEK)),
  ).size;
  const inRamp = activeWeeks < cfg.rampWeeks;
  const phase: CadencePhase = inRamp ? "ramp" : "growth";
  const { targetPerWeek, ceilingPerWeek } = inRamp ? cfg.ramp : cfg.growth;
  const phaseLabel = inRamp
    ? `Изграждане · ${activeWeeks}/${cfg.rampWeeks} седм.`
    : "Растеж · месец 4+";

  const last7 = times.filter((t) => t > nowMs - WEEK).length;
  const last30 = times.filter((t) => t > nowMs - 30 * DAY).length;
  const daysSinceLast = Math.floor((nowMs - lastMs) / DAY);

  // Priority order: too-many first (quality risk), then quiet-gap (the worst
  // for a young domain), then on/under pace.
  let state: CadenceState;
  if (last7 > ceilingPerWeek) state = "over";
  else if (daysSinceLast > cfg.maxGapDays) state = "late";
  else if (last7 >= targetPerWeek) state = "on_track";
  else if (daysSinceLast >= cfg.graceGapDays) state = "behind";
  else state = "on_track";

  const { tone, headline, detail } = describe(state, {
    last7,
    targetPerWeek,
    ceilingPerWeek,
    daysSinceLast,
    maxGapDays: cfg.maxGapDays,
  });

  return {
    totalPublished: total,
    state,
    tone,
    phase,
    phaseLabel,
    weekIndex,
    activeWeeks,
    targetPerWeek,
    ceilingPerWeek,
    last7,
    last30,
    daysSinceLast,
    lastPublishedISO: new Date(lastMs).toISOString(),
    firstPublishedISO: new Date(firstMs).toISOString(),
    weekly,
    headline,
    detail,
  };
}

function describe(
  state: CadenceState,
  n: {
    last7: number;
    targetPerWeek: number;
    ceilingPerWeek: number;
    daysSinceLast: number;
    maxGapDays: number;
  },
): { tone: CadenceTone; headline: string; detail: string } {
  switch (state) {
    case "over":
      return {
        tone: "warning",
        headline: "Твърде много",
        detail: `${n.last7} статии за последните 7 дни при таван ${n.ceilingPerWeek} за тази фаза. Намали темпото — на млад домейн качеството и липсата на застъпени ключови думи бият количеството; претупаните статии разреждат авторитета.`,
      };
    case "late":
      return {
        tone: "danger",
        headline: "Закъсняваш",
        detail: `${n.daysSinceLast} дни без нова статия (целта е до ${n.maxGapDays}). Дългите паузи свиват обхождането от Google, новите статии се индексират по-бавно и ритъмът се губи.`,
      };
    case "behind":
      return {
        tone: "warning",
        headline: "Под темпото",
        detail: `${n.last7}/${n.targetPerWeek} за последните 7 дни и вече ${n.daysSinceLast} дни от последната. Пусни следващата статия, за да задържиш редовния каданс.`,
      };
    case "on_track":
    default:
      return {
        tone: "success",
        headline: "По график",
        detail:
          n.last7 >= n.targetPerWeek
            ? `${n.last7}/${n.targetPerWeek} статии за последните 7 дни — точно в ритъма. Редовната прясна публикация кара Google да обхожда и индексира по-често.`
            : `${n.last7}/${n.targetPerWeek} за 7 дни и още си в ритъма. Пусни следващата до ден-два, за да хванеш целта ${n.targetPerWeek}/седмица.`,
      };
  }
}
