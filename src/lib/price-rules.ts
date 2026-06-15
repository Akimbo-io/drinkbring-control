/**
 * Competitive-repricing rules engine.
 *
 * Implements the spec agreed in XYconst/drinkbring-product-catalog
 * PRICE-OPTIMIZATION.md:
 *   - Target: match the lowest competitor price (or beat it by `beatByPct`).
 *   - Rounding: down to a "pretty" .99 ending (19.99 style).
 *   - Guards: skip weak matches (bad-match protection), quarantine
 *     implausibly-low offers (≤ `minPlausibleRatio` of our price — almost
 *     always a different volume, e.g. a 50ml mini, or a wrong price), and cap
 *     the drop at `maxDropPct` of our current price so one mis-matched
 *     listing can't nuke a price.
 *   - Margin floor (cost + min%) is NOT live yet — cost prices are an open
 *     point in the spec (missing from the Microinvest export). When cost data
 *     lands, add `costPrice` to SuggestInput and clamp here.
 *
 * V1 scope: undercut handling only (a competitor is cheaper than us).
 * Raise-up suggestions (we're the only seller) are a later iteration.
 *
 * All money math is integer stotinki to avoid floating-point drift.
 */

export type PriceRules = {
  /** Ignore matches below this confidence (0..1) — bad-match guard. */
  minConfidence: number;
  /** 0 = match the lowest exactly; 2 = undercut it by 2%. */
  beatByPct: number;
  /** Never suggest below (our price − this %). Caps damage from bad matches. */
  maxDropPct: number;
  /** Round the target down to a .99 ending. */
  prettyRounding: boolean;
  /** Don't bother suggesting for differences under this (EUR). */
  minDeltaEur: number;
  /**
   * Quarantine: never suggest from an offer at ≤ this fraction of our price.
   * Such pairs (e.g. our 700ml at 85.90 € vs a 50ml mini at 17.18 €) are
   * data-quality problems, not market signals — they surface in the
   * "За проверка" review list instead. Mirrors OUTLIER_LOW in competitors.ts.
   */
  minPlausibleRatio: number;
};

/** Defaults per PRICE-OPTIMIZATION.md examples; thresholds adjustable by Valentin. */
export const DEFAULT_RULES: PriceRules = {
  minConfidence: 0.7,
  beatByPct: 0,
  maxDropPct: 25,
  prettyRounding: true,
  minDeltaEur: 0.05,
  minPlausibleRatio: 0.5,
};

export type SuggestInput = {
  ourPrice: number | null;        // EUR
  lowestPrice: number | null;     // EUR — lowest competitor offer
  matchConfidence: number | null; // 0..1
};

export type PriceSuggestion = {
  suggestedEur: number; // what we propose to set
  targetEur: number;    // the pre-rounding target (lowest − beatBy%)
  deltaEur: number;     // suggested − our current (negative = drop)
  dropPct: number;      // |delta| as % of our current price
  capped: boolean;      // true → maxDropPct guard kicked in; review the match!
  reason: string;       // short Bulgarian explanation for the UI
};

const toCents = (bgn: number) => Math.round(bgn * 100);
const toEur = (cents: number) => Number((cents / 100).toFixed(2));

/** Largest .99-ending value ≤ cents (7820 → 7799, 1999 → 1999). */
function prettyDownCents(cents: number): number {
  const candidate = Math.floor(cents / 100) * 100 + 99;
  const result = candidate > cents ? candidate - 100 : candidate;
  return result > 0 ? result : cents; // tiny prices: don't round below zero
}

/**
 * Suggest a corrected price, or null when no action is warranted
 * (no data, weak match, we already win, or the difference is noise).
 */
export function suggestPrice(
  input: SuggestInput,
  rules: PriceRules = DEFAULT_RULES,
): PriceSuggestion | null {
  const { ourPrice, lowestPrice, matchConfidence } = input;
  if (ourPrice == null || lowestPrice == null || ourPrice <= 0 || lowestPrice <= 0) {
    return null;
  }
  // Outlier quarantine: an offer at ≤ half our price is a different volume or
  // a wrong price, not a real market signal — never build a suggestion on it.
  if (lowestPrice / ourPrice <= rules.minPlausibleRatio) return null;
  if ((matchConfidence ?? 0) < rules.minConfidence) return null;

  const ourCents = toCents(ourPrice);
  const lowestCents = toCents(lowestPrice);
  // V1: only react when we're undercut.
  if (lowestCents >= ourCents) return null;

  const targetCents = Math.round(lowestCents * (1 - rules.beatByPct / 100));
  let suggestedCents = rules.prettyRounding
    ? prettyDownCents(targetCents)
    : targetCents;

  // Damage cap: a single bad match must not be able to slash the price.
  const floorCents = Math.round(ourCents * (1 - rules.maxDropPct / 100));
  let capped = false;
  if (suggestedCents < floorCents) {
    suggestedCents = rules.prettyRounding
      ? prettyDownCents(floorCents + 100) // nearest .99 at/above the floor
      : floorCents;
    if (suggestedCents < floorCents) suggestedCents = floorCents;
    capped = true;
  }

  const deltaCents = suggestedCents - ourCents;
  if (Math.abs(deltaCents) < toCents(rules.minDeltaEur)) return null;
  // Capped suggestions can end up ≥ our current price — nothing useful to do.
  if (deltaCents >= 0) return null;

  const dropPct = (Math.abs(deltaCents) / ourCents) * 100;
  const reason = capped
    ? `ограничено до −${rules.maxDropPct}% защита — провери съвпадението, конкурентната цена е още по-ниска`
    : rules.beatByPct > 0
      ? `бие най-ниската с ${rules.beatByPct}%`
      : "изравнява най-ниската на пазара (закръглено до .99)";

  return {
    suggestedEur: toEur(suggestedCents),
    targetEur: toEur(targetCents),
    deltaEur: toEur(deltaCents),
    dropPct: Number(dropPct.toFixed(1)),
    capped,
    reason,
  };
}
