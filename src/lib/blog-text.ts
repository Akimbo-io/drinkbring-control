/**
 * Deterministic text hygiene for blog articles — runs on every generated doc,
 * every editor save, and again right before anything is sent to CloudCart.
 *
 * Frina's review (11 Sep):
 *   1. Dashes: she wants „интервал, късо тире, интервал“ („ – “) everywhere,
 *      never the long em dash (—) or a spaced hyphen („ - “).
 *   2. Literal „<strong>“ text leaked into published articles (FAQ answers and
 *      intros). The renderer escapes plain-text fields (FAQ, snippet), so a model
 *      that writes <strong> there produced visible „&lt;strong&gt;“ on the site.
 *   3. A handful of recurring Bulgarian spelling slips (летно, корегира, …).
 *
 * Pure module on purpose (no imports): the unit check
 * `npx tsx --test scripts/_blog-text.test.mts` runs it directly.
 *
 * Note: product copy keeps its own older rule (`stripEmDashes` in sanitize.ts,
 * dash → comma). This module is the blog's rule only.
 */

const H = "[^\\S\\r\\n]"; // horizontal whitespace only (never \n / \r)

// ---------------------------------------------------------------------------
// 1. Dashes
// ---------------------------------------------------------------------------

/**
 * Normalise every dash used as a separator to a spaced en dash: „дума – дума“.
 *
 * - em dash / horizontal bar (—, ―), spaced double hyphen („ -- “) → „ – “
 * - spaced hyphen („дума - дума“) → „ – “
 * - en dash with missing or irregular spacing („дума–дума“, „дума –дума“) → „ – “
 * - a dash that opens a line or a text node (dialogue/bullet) → „– “
 * - numeric ranges stay an UNSPACED en dash, the Bulgarian norm: „12–15 €“,
 *   „40 – 43%“ → „40–43%“
 * - hyphens inside words/slugs/dates („джин-тоник“, „2026-10-22“) are untouched.
 *
 * Idempotent: running it twice gives the same result.
 */
export function normalizeDashes(
  input: string | null | undefined,
  opts: { html?: boolean } = {},
): string {
  if (!input) return "";
  // In an HTML text node, „start of the node“ is usually just the edge of an
  // inline tag („<a>линк</a> — текст“), so the dash keeps a space on both
  // sides; leading whitespace after a block tag is invisible anyway.
  const lineStart = opts.html ? " – " : "$1– ";
  return (
    input
      // HTML entities for dashes (harmless in plain text, needed in HTML text nodes)
      .replace(/&(?:mdash|horbar);|&#8212;|&#x2014;|&#8213;|&#x2015;/gi, "—")
      .replace(/&ndash;|&#8211;|&#x2013;/gi, "–")
      // &nbsp; glued to a dash → plain space so the spacing rules below see it
      .replace(/&nbsp;(?=[—―–-])/g, " ")
      .replace(/([—―–-])&nbsp;/g, "$1 ")
      // Numeric ranges: any dash between digits → unspaced en dash. A hyphen
      // only counts when spaced on both sides („40 - 43“), so dates/codes stay.
      .replace(new RegExp(`(\\d)${H}*[–—―]${H}*(?=\\d)`, "g"), "$1–")
      .replace(new RegExp(`(\\d)${H}+-${H}+(?=\\d)`, "g"), "$1–")
      // A dash that opens a line / text node: dialogue or bullet → „– “.
      .replace(new RegExp(`^(${H}*)(?:[—―]|-{2,}|-(?=${H}))${H}*`, "gm"), lineStart)
      // Em dash / horizontal bar mid-text (any spacing) → „ – “.
      .replace(new RegExp(`${H}*[—―]${H}*`, "g"), " – ")
      // Spaced double hyphen / spaced hyphen → „ – “.
      .replace(new RegExp(`${H}+-{1,3}${H}+`, "g"), " – ")
      // En dash with missing/irregular spacing between non-digits → „ – “.
      .replace(new RegExp(`(\\S)${H}*–${H}*(?=(\\S))`, "g"), (m, a: string, b: string) =>
        /\d/.test(a) && /\d/.test(b) ? m : `${a} – `,
      )
  );
}

// ---------------------------------------------------------------------------
// 2. <strong> leaks
// ---------------------------------------------------------------------------

/** Escaped strong/b tags that render as literal text: &lt;strong&gt;, &amp;lt;/b&amp;gt; … */
const ESCAPED_STRONG_RE =
  /&(?:amp;)*lt;\s*\/?\s*(?:strong|b)\b(?:(?!&(?:amp;)*gt;)[^<>])*&(?:amp;)*gt;/gi;
/** JSON-escaped variants (<strong>) — what a JSON-LD block carries. */
const UNICODE_STRONG_RE = /\\u003c\s*\/?\s*(?:strong|b)\b[^<>\\]*(?:>|\\u003e)/gi;
/** Real tags (with or without attributes). `\b` keeps <br>/<blockquote>/<body> out. */
const REAL_STRONG_RE = /<\s*\/?\s*(?:strong|b)\b[^<>]*>/gi;
/** A tag that was never closed with „>“ and runs straight into text: „<strongСъвет“. */
const BROKEN_STRONG_RE = /<\s*\/?\s*(?:strong|b)(?=[^\s>/a-z0-9]|$)/gi;
/** Markdown bold the model sometimes emits instead of HTML. */
const MD_BOLD_RE = /\*\*([^*\n<>]{1,200}?)\*\*/g;

/** Plain-text field: drop every form of strong/b markup, keep the words. */
export function stripStrongTags(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .replace(ESCAPED_STRONG_RE, "")
    .replace(UNICODE_STRONG_RE, "")
    .replace(REAL_STRONG_RE, "")
    .replace(BROKEN_STRONG_RE, "")
    .replace(MD_BOLD_RE, "$1");
}

/** Block-level tags a <strong> must never span; open bolds are closed before them. */
const BLOCK_TAG = "p|li|h[1-6]|div|td|th|tr|table|thead|tbody|tfoot|blockquote|ul|ol|nav|figure|figcaption|section|hr|br";
const BALANCE_RE = new RegExp(
  `<script\\b[\\s\\S]*?<\\/script>|<(\\/?)(strong|b)(\\s[^>]*)?>|<\\/?(?:${BLOCK_TAG})\\b[^>]*>`,
  "gi",
);

/**
 * Make real <strong>/<b> tags well-formed: an orphan closing tag is dropped, an
 * unclosed one is closed at the end of its block (never bolding the rest of the
 * article), and empty pairs are removed.
 */
export function balanceStrongTags(html: string): string {
  const open: string[] = [];
  const closeAll = () => {
    let s = "";
    while (open.length) s += `</${open.pop()}>`;
    return s;
  };
  const out = html.replace(BALANCE_RE, (m, slash: string | undefined, name: string | undefined) => {
    if (m.toLowerCase().startsWith("<script")) return m;
    if (name) {
      const tag = name.toLowerCase();
      if (!slash) {
        open.push(tag);
        return m;
      }
      const at = open.lastIndexOf(tag);
      if (at < 0) return ""; // orphan close → drop
      let s = "";
      while (open.length > at + 1) s += `</${open.pop()}>`;
      open.pop();
      return `${s}</${tag}>`;
    }
    return closeAll() + m; // block boundary
  });
  return (out + closeAll()).replace(/<(strong|b)(\s[^>]*)?>(\s*)<\/\1>/gi, "$3");
}

// ---------------------------------------------------------------------------
// 3. Recurring Bulgarian slips (deterministic safety net under the AI proofread)
// ---------------------------------------------------------------------------

/** Word-start guard: JS `\b` does not work on Cyrillic. */
const WS = "(?<![\\p{L}\\p{N}])";
const BG_FIXES: Array<[RegExp, string]> = [
  // „летно/летна“ → „лятно/лятна“ (я-кане before а/о; „летни“ stays). Word start only, so „пролетна“ is safe.
  [new RegExp(`${WS}([Лл])етн(?=[ао])`, "gu"), "$1ятн"],
  // „корегира/корегиране“ → „коригира/коригиране“
  [new RegExp(`${WS}([Кк])орегир`, "gu"), "$1оригир"],
  // „свинско врат“ → „свински врат“ (врат is masculine)
  [new RegExp(`${WS}([Сс])винско(${H}+врат)(?![\\p{L}])`, "gu"), "$1вински$2"],
  // „наряжи/наряжете“ → „нарежи/нарежете“ („наряза“ is correct and untouched)
  [new RegExp(`${WS}([Нн])аряж(?=и|ете)`, "gu"), "$1ареж"],
  // „изключително напитка“ → „изключителна напитка“ (adjective, not adverb)
  [new RegExp(`${WS}([Ии])зключително(${H}+напитка)(?![\\p{L}])`, "gu"), "$1зключителна$2"],
  [new RegExp(`${WS}([Ии])зключително(${H}+напитки)(?![\\p{L}])`, "gu"), "$1зключителни$2"],
];

export function fixBlogSpelling(input: string | null | undefined): string {
  if (!input) return "";
  let out = input;
  for (const [re, to] of BG_FIXES) out = out.replace(re, to);
  return out;
}

// ---------------------------------------------------------------------------
// Composed passes
// ---------------------------------------------------------------------------

/** Plain-text field (title, meta, FAQ q/a, snippet, tags…): no markup, clean dashes. */
export function cleanBlogPlainText(input: string | null | undefined): string {
  return fixBlogSpelling(normalizeDashes(stripStrongTags(input)));
}

const SEGMENT_RE =
  /(<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>|<!--[\s\S]*?-->|<[^>]*>)/gi;
const LD_SCRIPT_RE = /^(<script\b[^>]*type=["']application\/ld\+json["'][^>]*>)([\s\S]*?)(<\/script>)$/i;

/**
 * Apply `fn` to visible text only: never to tag markup/attributes (inline CSS
 * like `calc(100% - 8px)` must survive), comments or <style>. JSON-LD blocks
 * go to `ldFn` (their strings are visible to Google); other scripts pass through.
 */
export function mapHtmlText(
  html: string,
  fn: (text: string) => string,
  ldFn?: (value: string) => string,
): string {
  return html
    .split(SEGMENT_RE)
    .map((part, i) => {
      if (i % 2 === 0) return fn(part);
      if (ldFn) {
        const m = LD_SCRIPT_RE.exec(part);
        if (m) return m[1] + mapJsonStrings(m[2], ldFn) + m[3];
      }
      return part;
    })
    .join("");
}

/** Map every string value inside a JSON document; unparseable JSON is left as is. */
function mapJsonStrings(json: string, fn: (value: string) => string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return json;
  }
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return fn(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    }
    return v;
  };
  const lead = json.match(/^\s*/)?.[0] ?? "";
  const tail = json.match(/\s*$/)?.[0] ?? "";
  return lead + JSON.stringify(walk(parsed), null, 2).replace(/</g, "\\u003c") + tail;
}

/**
 * The full deterministic pass over article HTML (a fragment or a whole body):
 * escaped/markdown/broken <strong> fixed, real ones balanced, dashes and the
 * known spelling slips corrected in visible text and in JSON-LD strings.
 */
export function polishBlogHtml(html: string | null | undefined): string {
  if (!html) return "";
  const text = mapHtmlText(
    html.replace(BROKEN_STRONG_RE, ""),
    (t) =>
      fixBlogSpelling(
        normalizeDashes(
          t
            .replace(ESCAPED_STRONG_RE, "")
            .replace(MD_BOLD_RE, "<strong>$1</strong>"),
          { html: true },
        ),
      ),
    cleanBlogPlainText,
  );
  return balanceStrongTags(text);
}

/** Minimal structural view of the generator's doc (see BlogDoc in blog-generate). */
type DocLike = {
  title: string;
  slug?: string;
  meta_title?: string;
  meta_description?: string;
  category?: string;
  tags?: string[];
  intro_html?: string;
  snippet_answer?: string;
  blocks?: Array<Record<string, unknown>>;
  faq?: Array<{ q: string; a: string }>;
  closing_html?: string;
};

const DOC_HTML_KEYS = new Set(["intro_html", "html", "closing_html"]);
const DOC_SKIP_KEYS = new Set(["slug", "type", "id"]);

/**
 * Clean a model-written doc BEFORE it is rendered or stored: HTML fields get
 * `polishBlogHtml`, plain-text fields (which the renderer escapes — the origin
 * of the visible „<strong>“ leak) get `cleanBlogPlainText`. Slug/ids untouched.
 */
export function cleanBlogDoc<T extends DocLike>(doc: T): T {
  const walk = (v: unknown, key: string): unknown => {
    if (typeof v === "string") {
      if (DOC_SKIP_KEYS.has(key)) return v;
      return DOC_HTML_KEYS.has(key) ? polishBlogHtml(v) : cleanBlogPlainText(v);
    }
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === "object") {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    }
    return v;
  };
  return walk(doc, "") as T;
}
