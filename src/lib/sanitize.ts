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
