/**
 * SEO meta text helper, shared by the server (CloudCart create/push) and the
 * browser (the review panel previews the meta the operator is about to ship).
 *
 * Lives apart from `@/lib/cloudcart` on purpose: that module is an 857-line API
 * client with credentials in it, and importing it into a client component would
 * drag the whole thing into the browser bundle.
 */

/** Squeeze any text into a valid ≤160-char meta description, cut on a word. */
export function toMetaDescription(source: string, max = 160): string {
  const text = source
    .replace(/<[^>]*>/g, " ") // drop any HTML tags
    .replace(/\s+/g, " ") // collapse newlines/whitespace to single spaces
    .trim();
  if (text.length <= max) return text;
  // Leave room for the ellipsis, then back up to the last word boundary.
  const slice = text.slice(0, max - 1);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = (lastSpace > max * 0.5 ? slice.slice(0, lastSpace) : slice).replace(
    /[\s.,;:!?–—-]+$/,
    "",
  );
  return `${cut}…`;
}
