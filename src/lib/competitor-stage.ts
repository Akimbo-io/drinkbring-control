/**
 * Single source of truth for the /competitors price-monitor "stage" split,
 * shared by the SERVER (whole-set counts in getCompetitorPriceData) and the
 * CLIENT (the stage tabs in price-monitor.tsx).
 *
 * Why this file exists: the counts and the row filter used to be two separate
 * hand-written copies that drifted. "Над нас" ended up testing `d > 0` on both
 * sides — the SAME direction as "Под нас" — so the tab counted/showed "we're
 * dearer" instead of "we're cheaper", and clicking it did nothing useful. One
 * predicate here keeps the tab count, the table filter, and the pager total in
 * lockstep forever.
 *
 * All comparison runs on the EFFECTIVE (discounted-when-on-promo) price, which
 * is what both callers already pass as `ourPrice`.
 */

export type CompetitorStage = "all" | "undercut" | "even" | "above";

/** Prices within half a cent are "equal" — that's rounding noise, not a gap. */
export const STAGE_EPSILON = 0.005;

/**
 * Where a product sits versus the cheapest competitor offer, or null when there
 * is no comparable pair (a row missing either price belongs to no stage):
 *  - "undercut" — we're dearer than the cheapest rival (they sit ПОД нас) → consider lowering
 *  - "even"     — same price within rounding
 *  - "above"    — we're cheaper than every rival (they sit НАД нас) → room to RAISE
 */
export function classifyStage(
  ourPrice: number | null,
  lowestPrice: number | null,
): Exclude<CompetitorStage, "all"> | null {
  if (ourPrice == null || lowestPrice == null) return null;
  const d = ourPrice - lowestPrice;
  if (Math.abs(d) < STAGE_EPSILON) return "even";
  return d > 0 ? "undercut" : "above";
}

/** True when a row belongs under the given stage tab. "all" matches everything. */
export function matchesStage(
  stage: CompetitorStage,
  ourPrice: number | null,
  lowestPrice: number | null,
): boolean {
  if (stage === "all") return true;
  return classifyStage(ourPrice, lowestPrice) === stage;
}

/**
 * Above this competitor/our price ratio a gap is implausible — a different
 * volume or a bad price, not a real chance to raise. Mirrors getPriceOutliers'
 * OUTLIER_HIGH band (those rows live in "За проверка"), so they don't masquerade
 * as top repricing opportunities here.
 */
const CREDIBLE_RATIO_MAX = 2;

/**
 * Ranking score for the "Над нас" tab — a combination of HOW MUCH room there is
 * to raise and HOW TRUSTWORTHY the match is, so the top of the tab is real
 * opportunities, not 100%-confidence rows sitting a cent under the market.
 *
 *   score = headroom (how far below the cheapest rival we sit, as a fraction of
 *           our price) × match confidence (0..1)
 *
 * A 1-cent gap scores ~0 however certain it is; a 60%-below match at 0.9 scores
 * high. Implausible gaps (rival more than 2× our price — likely a volume/data
 * mismatch) score 0 so they sink instead of dominating. Returns 0 for any row
 * that isn't a real, credible "above" opportunity.
 */
export function aboveOpportunityScore(
  ourPrice: number | null,
  lowestPrice: number | null,
  confidence: number | null,
): number {
  if (ourPrice == null || lowestPrice == null || ourPrice <= 0) return 0;
  const ratio = lowestPrice / ourPrice;
  if (ratio <= 1 || ratio > CREDIBLE_RATIO_MAX) return 0;
  return (ratio - 1) * (confidence ?? 0);
}

/** Narrow an untrusted ?stage= query value to a real stage (defaults to "all"). */
export function parseStage(value: string | null | undefined): CompetitorStage {
  return value === "undercut" || value === "even" || value === "above"
    ? value
    : "all";
}
