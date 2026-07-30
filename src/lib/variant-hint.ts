/**
 * Flag products whose NAME says the bottle is a special variant — a gift set
 * with glasses, a wooden barrel, a novelty shape — so the operator gives the
 * auto-found source photo a second look before pushing.
 *
 * Why this exists: the relevance gate in `image-search.ts` is a junk filter, not
 * an identity check. Its prompt accepts "the actual product, OR a close
 * bottle/can/box", so it correctly rejects anime art and LEGO but happily passes
 * the PLAIN bottle when the product is actually the mushroom-shaped wooden one
 * (Debowa Oak Vodka Mushroom shipped a generic glass Debowa this way).
 *
 * Tightening the gate to demand an exact variant match is the wrong trade: the
 * gate is fail-closed, so every false rejection becomes NO image at all. This is
 * a non-blocking nudge instead — it costs nothing, blocks nothing, and points
 * attention at the ~8% of the catalog where the name implies a distinctive form.
 *
 * NOTE: JavaScript's `\b` is ASCII-only, so it silently never matches around
 * Cyrillic. Latin tokens get a real word boundary (so "barrel" doesn't fire on
 * "Barrelhouse" and, more importantly, "ball" never fires on "Ballantine's");
 * Cyrillic tokens are matched as substrings, which is safe because they are
 * long and distinctive and need to catch inflected endings („подаръчна",
 * „дървена", „бъчвичка").
 */

/** Cyrillic stems — substring match, so inflected endings are covered. */
const CYRILLIC_TOKENS = [
  "подарък",
  "подаръч",
  "чаша",
  "чаши",
  "комплект",
  "бъчв",
  "гъба",
  "дървен",
  "керамич",
  "карафа",
  "фигур",
  "череп",
  "книга",
  "глобус",
  "сабя",
  "музикал",
  "ракла",
  "тубус",
  "ковчеж",
];

/** Latin tokens — whole-word match. */
const LATIN_TOKENS = [
  "gift",
  "set",
  "glass",
  "glasses",
  "tumbler",
  "barrel",
  "mushroom",
  "wooden",
  "ceramic",
  "decanter",
  "carafe",
  "figurine",
  "skull",
  "book",
  "globe",
  "sword",
  "canister",
];

const LATIN_RE = new RegExp(`\\b(${LATIN_TOKENS.join("|")})\\b`, "i");

/**
 * The form-factor word found in the product name, or null when the name reads
 * like an ordinary bottle. The matched word is returned (not just a boolean) so
 * the UI can name it and the warning reads as specific rather than generic.
 */
export function variantHint(name: string | null | undefined): string | null {
  const n = (name ?? "").trim();
  if (!n) return null;

  const lower = n.toLowerCase();
  for (const t of CYRILLIC_TOKENS) {
    if (lower.includes(t)) return t;
  }
  return LATIN_RE.exec(n)?.[1]?.toLowerCase() ?? null;
}
