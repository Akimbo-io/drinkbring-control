/**
 * HTML sanitisation for everything that crosses the trust boundary between
 * CloudCart admin / LLM output and our DOM (modal) or CloudCart storefront
 * (PATCH push-back).
 *
 * Threat model:
 *   - CloudCart admin lets the operator paste rich text. A paste-from-Word /
 *     supplier-page can plant <script>, on*= handlers, javascript: URIs.
 *     When our modal opens, the dashboard origin runs that script with
 *     authenticated cookies → silent push to the live shop.
 *   - The LLM enrichment prompt is constrained, but a single bad run could
 *     emit <script>. We send the text back to CloudCart as the product
 *     description; CloudCart renders product descriptions as HTML.
 *
 * Allowlist is intentionally narrow — product descriptions only need basic
 * formatting tags, not iframes, forms, media embeds, or arbitrary attributes.
 *
 * Implementation note: we use `sanitize-html` (pure JS) instead of
 * `isomorphic-dompurify` because the latter pulls jsdom, which has CJS/ESM
 * conflicts in Vercel's serverless Node runtime (html-encoding-sniffer →
 * @exodus/bytes ESM not requirable from CJS).
 */
import sanitizeHtmlLib from "sanitize-html";

const ALLOWED_TAGS = [
  "p", "br", "strong", "b", "em", "i", "u", "s",
  "ul", "ol", "li",
  "a",
  "h1", "h2", "h3", "h4", "h5", "h6",
  "span", "div",
  "blockquote",
];

const ALLOWED_ATTR_BY_TAG: Record<string, string[]> = {
  a:    ["href", "title", "target", "rel", "class"],
  span: ["class"],
  div:  ["class"],
  p:    ["class"],
  // Other tags: no attributes at all.
};

const ALLOWED_SCHEMES = ["http", "https", "mailto", "tel"];

/**
 * Returns a safe HTML string. Empty/null input → empty string (not null).
 * Strips ALL on*= handlers, script tags, javascript: URIs, dangerous tags.
 */
export function sanitizeHtml(input: string | null | undefined): string {
  if (!input) return "";
  return sanitizeHtmlLib(input, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: ALLOWED_ATTR_BY_TAG,
    allowedSchemes: ALLOWED_SCHEMES,
    // anchor allowedSchemes guards href; relative URIs (#anchor) still pass
    allowedSchemesAppliedToAttributes: ["href"],
    allowProtocolRelative: false,
    // Drop the tag but keep the text inside if a disallowed tag is encountered
    // — matches DOMPurify's KEEP_CONTENT: true behaviour.
    nonTextTags: ["style", "script", "textarea", "option", "noscript"],
  }).trim();
}

/**
 * Hard cap for any description we'd PATCH to CloudCart. Their CMS practical
 * limit is unknown but somewhere in the 64KB ballpark — anything more is
 * almost certainly a runaway LLM and we refuse it server-side.
 */
export const MAX_DESCRIPTION_LENGTH = 64_000;

/**
 * Remove em dashes from AI-generated, client-facing copy. Standing operator
 * rule: never an em dash in generated text — use a comma or parentheses. The
 * generation prompts ask for this, but models don't always comply, so this is
 * the deterministic final pass applied to titles / descriptions / captions
 * before they are saved or pushed live.
 *
 * - "word — word" / "word—word" (em dash U+2014 or horizontal bar U+2015) → "word, word"
 * - a spaced en dash used as a separator ("word – word") → "word, word"
 * - numeric ranges ("12–15", "40 – 43%") are PRESERVED as a range, not enumerated.
 * - paragraph/line breaks are PRESERVED: matching uses horizontal whitespace only,
 *   so a dash next to a newline never merges two lines; a dash that STARTS a line
 *   (a bullet) is dropped, keeping its text.
 */
export function stripEmDashes(input: string | null | undefined): string {
  if (!input) return "";
  const H = "[^\\S\\r\\n]"; // horizontal whitespace only (never \n / \r)
  return input
    // Protect numeric ranges: collapse "40 – 43" / "12—15" to an unspaced en
    // dash so the separator rules below leave them as a range.
    .replace(new RegExp(`(\\d)${H}*[–—―]${H}*(\\d)`, "g"), "$1–$2")
    // A dash that starts a line is a bullet — drop it, keep the text.
    .replace(new RegExp(`^${H}*[—―–]${H}*`, "gm"), "")
    // Em dash / horizontal bar mid-text → comma.
    .replace(new RegExp(`${H}*[—―]${H}*`, "g"), ", ")
    // Spaced en dash used as a separator (numeric ranges already protected).
    .replace(new RegExp(`(\\S)${H}+–${H}+(\\S)`, "g"), "$1, $2")
    // Tidy: space-before-comma, doubled commas, and dangling line-edge commas.
    .replace(new RegExp(`${H}+,`, "g"), ",")
    .replace(new RegExp(`,(?:${H}*,)+`, "g"), ",")
    .replace(new RegExp(`(^|\\n)${H}*,${H}*`, "g"), "$1")
    .replace(new RegExp(`,${H}*(\\n|$)`, "g"), "$1")
    .trim();
}
