/**
 * Money formatting helpers.
 *
 * The whole dashboard shows prices in EUR. Rendering them as the JSX
 * `{n.toFixed(2)} €` emits two text nodes ("12.50" and " €") joined by an
 * ordinary, *breakable* space, so the lone € drops onto its own line whenever
 * a column or sentence gets narrow. Joining the number and the symbol with a
 * non-breaking space (U+00A0) keeps "12.50 €" atomic at every width, which is
 * the correct fix instead of sprinkling `whitespace-nowrap` everywhere.
 */

/** Non-breaking space, so the currency symbol never wraps away from its value. */
const NBSP = String.fromCharCode(0x00a0); // U+00A0

/**
 * Format a EUR amount as a single unbreakable token, e.g. `12.50 €`.
 * Returns `fallback` ("—" by default) for null / undefined / non-finite input
 * so callers can drop their own null guards.
 */
export function eur(
  value: number | null | undefined,
  fallback = "—",
): string {
  if (value == null || !Number.isFinite(value)) return fallback;
  return `${value.toFixed(2)}${NBSP}€`;
}

/**
 * Same as {@link eur} but without the currency symbol, for the rare cell that
 * shows the bare number (e.g. a signed delta badge) yet still must not break.
 */
export function num(
  value: number | null | undefined,
  fractionDigits = 2,
  fallback = "—",
): string {
  if (value == null || !Number.isFinite(value)) return fallback;
  return value.toFixed(fractionDigits);
}
