/**
 * Read-layer for /blog (the SEO blog agent's screen) + the blog-specific
 * HTML sanitiser used by the inline-editor PATCH route.
 * Writes happen in the API routes via the service-role client.
 */
import sanitizeHtmlLib from "sanitize-html";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export type BlogPostRow = {
  id: number;
  slug: string;
  title: string;
  keyword: string;
  post_type: string;
  cluster: string | null;
  category: string | null;
  tags: string[];
  author: string;
  meta_title: string | null;
  meta_description: string | null;
  body_html: string;
  cover_image_url: string | null;
  status: "draft" | "in_review" | "published";
  warnings: string[];
  word_count: number;
  cloudcart_post_id: number | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  /** The brief this post was generated from — surfaced so the edit modal can
   *  pre-fill its config rail (topic + product types live only here). */
  brief: {
    topic?: string;
    keyword?: string;
    type?: string;
    cluster?: string;
    typesFilter?: string[];
    month?: number;
  } | null;
};

/**
 * An unfilled editor placeholder the model left in the text. Both bracket
 * styles and any case: the standard asks for „[ДАННИ: …]“ but a live article
 * shipped with „(Данни: година на основаване)“ (post 3, 2026-09 review).
 * Used by the renderer's warnings, the publish gate and the editor's PATCH.
 */
export const PLACEHOLDER_RE = /[\[(]\s*данни\s*:/iu;
export function hasPlaceholder(html: string | null | undefined): boolean {
  return !!html && PLACEHOLDER_RE.test(html);
}

const LIST_COLUMNS =
  "id, slug, title, keyword, post_type, cluster, category, tags, author, meta_title, meta_description, body_html, cover_image_url, status, warnings, word_count, cloudcart_post_id, published_at, created_at, updated_at, brief";

/**
 * The newest `limit` posts PLUS every published one, newest first. A live
 * article must stay reachable however old it is (to fix a dead photo and send
 * it again): with the newest 25 only, the three June articles (ids 3, 5, 6)
 * had silently dropped off the /blog screen by Nov 2026.
 */
export async function getBlogPosts(limit = 50): Promise<BlogPostRow[]> {
  try {
    const sb = await getSupabaseServerClient();
    const [recent, published] = await Promise.all([
      sb.from("blog_posts").select(LIST_COLUMNS).order("created_at", { ascending: false }).limit(limit),
      sb
        .from("blog_posts")
        .select(LIST_COLUMNS)
        .eq("status", "published")
        .order("created_at", { ascending: false })
        .limit(500),
    ]);
    if (recent.error) return [];
    const rows = [...(recent.data ?? []), ...(published.error ? [] : (published.data ?? []))] as BlogPostRow[];
    const byId = new Map<number, BlogPostRow>();
    for (const r of rows) byId.set(r.id, r);
    return [...byId.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  } catch {
    return [];
  }
}

/** One post by id (any status), or null. Same columns as the list. */
export async function getBlogPost(id: number): Promise<BlogPostRow | null> {
  try {
    const sb = await getSupabaseServerClient();
    const { data, error } = await sb
      .from("blog_posts")
      .select(LIST_COLUMNS)
      .eq("id", id)
      .maybeSingle();
    if (error || !data) return null;
    return data as BlogPostRow;
  } catch {
    return null;
  }
}

/**
 * Just the publish timestamps of every live post (ascending) — the raw signal
 * for the live cadence panel (График) on /blog. One tiny column, so we pull the
 * full history (a year at 2/week is ~100 rows) and measure real pace instead of
 * eyeballing the 25-row list slice. Published rows always carry published_at
 * (the publish route stamps it), so the not-null guard just drops legacy nulls.
 */
export async function getPublishedTimeline(limit = 400): Promise<string[]> {
  try {
    const sb = await getSupabaseServerClient();
    const { data, error } = await sb
      .from("blog_posts")
      .select("published_at")
      .eq("status", "published")
      .not("published_at", "is", null)
      .order("published_at", { ascending: true })
      .limit(limit);
    if (error) return [];
    return (data ?? [])
      .map((r) => (r as { published_at: string | null }).published_at)
      .filter((v): v is string => typeof v === "string");
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Blog HTML sanitiser (server-side, runs on every inline-editor save)
//
// Why not src/lib/sanitize.ts directly? That allowlist is tuned for product
// descriptions (no img/table/style) — running it over an article would strip
// the hero image, the product cards (tables with inline styles, „Купи“
// buttons) and the JSON-LD block, i.e. destroy the generated layout on the
// first save. This is the same `sanitize-html` engine with the superset of
// tags/attributes that renderArticle (blog-generate.ts) legitimately emits.
//
// Script policy: <script> survives ONLY as application/ld+json whose content
// parses as pure JSON (re-serialised with `<` escaped) — by definition inert
// data, никога executable JS. Everything else scripty is stripped as usual.
// ---------------------------------------------------------------------------

/** Generated articles run 30–80 KB with cards + JSON-LD; anything bigger is
 *  almost certainly a runaway paste and is refused server-side. */
export const MAX_BLOG_BODY_LENGTH = 300_000;

const BLOG_ALLOWED_TAGS = [
  "p", "br", "strong", "b", "em", "i", "u", "s",
  "ul", "ol", "li",
  "a",
  "h1", "h2", "h3", "h4", "h5", "h6",
  "span", "div",
  "blockquote",
  // article extras over the product-description allowlist:
  "img", "table", "thead", "tbody", "tfoot", "tr", "td", "th",
  "hr", "figure", "figcaption", "small", "sup", "sub",
  // Renderer parts that must survive an editor save untouched. Before these
  // were allowed, every body save flattened the table-of-contents box, broke
  // its jump links, dropped the Merriweather web font and the recipe icon.
  "nav", // table-of-contents box
  "link", // Google Fonts only, see linkIsGoogleFont
  "svg", "path", // the recipe card's inline line-icon (no script surface)
];

const BLOG_ALLOWED_ATTRS: Record<string, string[]> = {
  // renderArticle styles everything inline (email-grade HTML for CloudCart).
  "*": ["style"],
  a: ["href", "title", "target", "rel", "class"],
  img: ["src", "alt", "width", "height", "loading"],
  table: ["role", "cellpadding", "cellspacing", "border"],
  td: ["colspan", "rowspan", "align", "valign"],
  th: ["colspan", "rowspan", "align", "valign", "scope"],
  span: ["class"],
  div: ["class"],
  p: ["class"],
  // Heading anchors the table of contents jumps to (`#s-...`).
  h1: ["id"], h2: ["id"], h3: ["id"], h4: ["id"], h5: ["id"], h6: ["id"],
  link: ["rel", "href", "crossorigin"],
  svg: [
    "viewbox", "viewBox", "width", "height", "xmlns", "aria-hidden",
    "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin",
  ],
  path: ["d"],
};

/** Plain anchor ids only (the renderer's `s-<slug>`), so an odd id can't
 *  clobber storefront globals. */
const HEADING_ID_RE = /^[a-z][a-z0-9-]{0,120}$/;

/** A <link> survives only as the renderer's Google Fonts preconnect/stylesheet. */
function linkIsGoogleFont(attribs: Record<string, string>): boolean {
  const rel = (attribs.rel ?? "").trim().toLowerCase();
  const href = (attribs.href ?? "").trim();
  return (
    (rel === "preconnect" || rel === "stylesheet") &&
    /^https:\/\/fonts\.(googleapis|gstatic)\.com(\/|$)/.test(href)
  );
}

function keepPlainHeadingId(tagName: string, attribs: Record<string, string>) {
  const out = { ...attribs };
  if (out.id !== undefined && !HEADING_ID_RE.test(out.id)) delete out.id;
  return { tagName, attribs: out };
}

const LD_JSON_RE =
  /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

/**
 * Returns safe article HTML. Empty/null input → empty string.
 * Strips on*= handlers, javascript: URIs and every script except valid
 * JSON-LD (kept as data — see policy above). Keeps the inline styles,
 * images and tables the article renderer produces.
 */
export function sanitizeBlogHtml(input: string | null | undefined): string {
  if (!input) return "";

  // 1. Lift JSON-LD out as plain-text tokens so the sanitiser can't eat it.
  //    Only blocks that parse as JSON are kept; `<` is escaped on the way
  //    back so the re-embedded block can never break out of its script tag.
  const ldBlocks: string[] = [];
  const tokenised = input.replace(LD_JSON_RE, (_m, json: string) => {
    try {
      const parsed: unknown = JSON.parse(json);
      ldBlocks.push(
        `<script type="application/ld+json">${JSON.stringify(parsed).replace(/</g, "\\u003c")}</script>`,
      );
      return `@@LDJSON:${ldBlocks.length - 1}@@`;
    } catch {
      return ""; // not valid JSON → not trustable as data → dropped
    }
  });

  // 2. Sanitise everything else with the blog allowlist.
  const safe = sanitizeHtmlLib(tokenised, {
    allowedTags: BLOG_ALLOWED_TAGS,
    allowedAttributes: BLOG_ALLOWED_ATTRS,
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesAppliedToAttributes: ["href", "src"],
    allowProtocolRelative: false,
    // Styles pass through verbatim (our own renderer wrote them; inline CSS
    // cannot execute script in any modern browser, and the dashboard preview
    // runs in a fully sandboxed iframe anyway).
    parseStyleAttributes: false,
    nonTextTags: ["style", "script", "textarea", "option", "noscript"],
    transformTags: {
      h1: keepPlainHeadingId, h2: keepPlainHeadingId, h3: keepPlainHeadingId,
      h4: keepPlainHeadingId, h5: keepPlainHeadingId, h6: keepPlainHeadingId,
    },
    exclusiveFilter: (frame) => frame.tag === "link" && !linkIsGoogleFont(frame.attribs),
  });

  // 3. Put the (now provably-inert) JSON-LD back where it was.
  return safe
    .replace(/@@LDJSON:(\d+)@@/g, (_m, i: string) => ldBlocks[Number(i)] ?? "")
    .trim();
}
