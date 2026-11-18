/**
 * „Редактирай ръчно“ — the pure half of the blog's manual (WYSIWYG) editor.
 *
 * The edit modal lets an operator click into the article and type. The
 * generated structure must survive that untouched: the cover image, the
 * table of contents, product cards, recipe cards, the trust block, the web
 * font <link>s and the JSON-LD are NOT prose, so the operator never edits them.
 *
 *   splitForEditing(stored body)  → { editorHtml, parts }
 *       editorHtml = the article root's children, where every non-text block
 *       is wrapped in a placeholder `<div data-db-lock="N" contenteditable="false">`
 *       (it still renders, so the operator sees where the cards sit).
 *   mergeEdited(edited editorHtml, parts) → full body HTML
 *       every placeholder is swapped back for the ORIGINAL block, verbatim
 *       (whatever the browser did to it is discarded); a block the operator
 *       somehow removed is re-inserted where it was; new bare prose tags get
 *       the renderer's inline styles so they match the rest of the article.
 *
 * The result is sent to the same PATCH /api/blog/[id] as every other editor
 * save, i.e. through the same server-side sanitiser (sanitizeBlogHtml).
 *
 * Pure module (no imports, no DOM): `npx tsx --test scripts/_blog-manual-edit.test.mts`.
 * String-level on purpose: stored bodies are renderer output or a browser's
 * innerHTML, both well-formed (every non-void element is closed).
 */

export type ManualEditParts = {
  /** Everything before the article root (e.g. the Google Fonts <link>s). */
  prefix: string;
  /** The root's own open tag (`<div style="max-width:720px…">`), "" if none. */
  rootOpen: string;
  /** The root's close tag, "" if none. */
  rootClose: string;
  /** Everything after the article root (the JSON-LD <script>). */
  suffix: string;
  /** The locked blocks, verbatim, indexed by their placeholder number. */
  locks: string[];
  /** The prose carries the renderer's inline styles (every generated post):
   *  new bare tags get them too. Older unstyled bodies stay unstyled. */
  styled: boolean;
};

export type ManualEditSplit = { editorHtml: string; parts: ManualEditParts };

export type ManualEditMerge = {
  html: string;
  /** How many locked blocks were missing from the edit and put back. */
  restored: number;
};

/** Attribute that marks a locked block in the editor document. */
export const LOCK_ATTR = "data-db-lock";
/** Marks a locked block that renders nothing (script/link/style). */
export const LOCK_HIDDEN_ATTR = "data-db-lock-hidden";

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "source", "track", "wbr",
]);
const RAW_TEXT_TAGS = new Set(["script", "style", "textarea", "title"]);

/** Top-level tags the operator may type into. Everything else is locked. */
const PROSE_BLOCK_TAGS = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "blockquote",
]);
/** Inline tags that may sit loose at the root level (still prose). */
const PROSE_INLINE_TAGS = new Set([
  "a", "b", "strong", "i", "em", "u", "s", "span", "br", "small", "sup", "sub",
]);
/** A prose block that carries one of these is a media block, not text. */
const MEDIA_INSIDE_RE = /<(img|table|svg|iframe|video|picture|figure|script|form|nav)\b/i;
/** Locked blocks that render nothing: hidden in the editor. */
const INVISIBLE_TAGS = new Set(["script", "style", "link", "meta"]);

type Node =
  | { kind: "text"; outer: string }
  | { kind: "comment"; outer: string }
  | {
      kind: "element";
      tag: string;
      outer: string;
      openTag: string;
      inner: string;
      closeTag: string;
    };

const OPEN_TAG_RE = /<([a-zA-Z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/y;
const ANY_TAG_RE = /<(\/?)([a-zA-Z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>|<!--[\s\S]*?-->/g;

/** Index just past the element that opens at `start` (whose open tag ends at
 *  `afterOpen`), or -1 when it is never closed. */
function findElementEnd(html: string, tag: string, afterOpen: number): { closeAt: number; end: number } | null {
  if (RAW_TEXT_TAGS.has(tag)) {
    const re = new RegExp(`</${tag}\\s*>`, "ig");
    re.lastIndex = afterOpen;
    const m = re.exec(html);
    return m ? { closeAt: m.index, end: m.index + m[0].length } : null;
  }
  let depth = 1;
  ANY_TAG_RE.lastIndex = afterOpen;
  let m: RegExpExecArray | null;
  while ((m = ANY_TAG_RE.exec(html))) {
    if (m[0].startsWith("<!--")) continue;
    const closing = m[1] === "/";
    const name = m[2].toLowerCase();
    if (!closing) {
      if (RAW_TEXT_TAGS.has(name)) {
        // Skip raw text (e.g. a JSON-LD body that mentions "</div>").
        const inner = findElementEnd(html, name, m.index + m[0].length);
        if (!inner) return null;
        ANY_TAG_RE.lastIndex = inner.end;
        continue;
      }
      if (VOID_TAGS.has(name) || m[0].endsWith("/>")) continue;
      depth++;
    } else {
      if (VOID_TAGS.has(name)) continue;
      depth--;
      if (depth === 0) return { closeAt: m.index, end: m.index + m[0].length };
    }
  }
  return null;
}

/** Split an HTML fragment into its top-level nodes. Never loses a byte:
 *  `nodes.map(n => n.outer).join("") === html`. */
function topLevelNodes(html: string): Node[] {
  const nodes: Node[] = [];
  let i = 0;
  let text = "";
  const flushText = () => {
    if (text) nodes.push({ kind: "text", outer: text });
    text = "";
  };
  while (i < html.length) {
    if (html.startsWith("<!--", i)) {
      const close = html.indexOf("-->", i + 4);
      const end = close < 0 ? html.length : close + 3;
      flushText();
      nodes.push({ kind: "comment", outer: html.slice(i, end) });
      i = end;
      continue;
    }
    if (html[i] === "<") {
      OPEN_TAG_RE.lastIndex = i;
      const m = OPEN_TAG_RE.exec(html);
      if (m) {
        const tag = m[1].toLowerCase();
        const openTag = m[0];
        const afterOpen = i + openTag.length;
        flushText();
        if (VOID_TAGS.has(tag) || openTag.endsWith("/>")) {
          nodes.push({ kind: "element", tag, outer: openTag, openTag, inner: "", closeTag: "" });
          i = afterOpen;
          continue;
        }
        const close = findElementEnd(html, tag, afterOpen);
        // Unclosed element: keep the rest as one opaque block (locked).
        const end = close ? close.end : html.length;
        const closeAt = close ? close.closeAt : html.length;
        nodes.push({
          kind: "element",
          tag,
          outer: html.slice(i, end),
          openTag,
          inner: html.slice(afterOpen, closeAt),
          closeTag: html.slice(closeAt, end),
        });
        i = end;
        continue;
      }
    }
    text += html[i];
    i++;
  }
  flushText();
  return nodes;
}

function isProse(node: Node): boolean {
  if (node.kind !== "element") return true; // text + comments stay where they are
  if (node.tag === "hr") return true; // a plain divider: the operator may drop it
  if (PROSE_INLINE_TAGS.has(node.tag)) return !MEDIA_INSIDE_RE.test(node.inner);
  if (!PROSE_BLOCK_TAGS.has(node.tag)) return false;
  return !MEDIA_INSIDE_RE.test(node.inner);
}

/** The article root: the one top-level <div> whose direct children include
 *  prose blocks (renderArticle's `max-width:720px` wrapper). */
function findRoot(nodes: Node[]): number {
  const candidates: number[] = [];
  nodes.forEach((n, idx) => {
    if (n.kind !== "element" || n.tag !== "div") return;
    const kids = topLevelNodes(n.inner);
    if (kids.some((k) => k.kind === "element" && PROSE_BLOCK_TAGS.has(k.tag))) {
      candidates.push(idx);
    }
  });
  return candidates.length === 1 ? candidates[0] : -1;
}

function placeholder(index: number, block: string, tag: string): string {
  const hidden = INVISIBLE_TAGS.has(tag) ? ` ${LOCK_HIDDEN_ATTR}=""` : "";
  return `<div ${LOCK_ATTR}="${index}" contenteditable="false"${hidden}>${block}</div>`;
}

/** Turn a stored article body into the editor document + the frozen parts. */
export function splitForEditing(body: string): ManualEditSplit {
  const html = body ?? "";
  const top = topLevelNodes(html);
  const rootIdx = findRoot(top);

  let prefix = "";
  let suffix = "";
  let rootOpen = "";
  let rootClose = "";
  let children: Node[];
  if (rootIdx >= 0) {
    const root = top[rootIdx] as Extract<Node, { kind: "element" }>;
    prefix = top.slice(0, rootIdx).map((n) => n.outer).join("");
    suffix = top.slice(rootIdx + 1).map((n) => n.outer).join("");
    rootOpen = root.openTag;
    rootClose = root.closeTag;
    children = topLevelNodes(root.inner);
  } else {
    children = top; // no single wrapper: the fragment itself is the root
  }

  const locks: string[] = [];
  const editorHtml = children
    .map((n) => {
      if (isProse(n)) return n.outer;
      locks.push(n.outer);
      return placeholder(locks.length - 1, n.outer, n.kind === "element" ? n.tag : "");
    })
    .join("");

  const styled = children.some(
    (n) => n.kind === "element" && n.tag === "p" && isProse(n) && /\sstyle\s*=/i.test(n.openTag),
  );
  return { editorHtml, parts: { prefix, rootOpen, rootClose, suffix, locks, styled } };
}

// ---------------------------------------------------------------------------
// Prose styling for tags the editor creates. Mirrors styleProse()/h2() in
// blog-generate.ts (kept in sync by scripts/_blog-manual-edit.test.mts, which
// renders a real article and compares). Only tags WITHOUT a style attribute
// are touched, so everything the renderer styled stays exactly as it was.
// ---------------------------------------------------------------------------
const SERIF = "'Merriweather', Georgia, 'Times New Roman', serif";
const ACCENT = "#f05423";

export const PROSE_STYLES: Record<string, string> = {
  p: "margin:0 0 18px;font-size:17px;line-height:1.75;color:#2b2b2b;",
  h2: `font-family:${SERIF};font-size:27px;font-weight:700;color:#1a1a1a;line-height:1.22;margin:42px 0 14px;`,
  h3: `font-family:${SERIF};font-size:21px;font-weight:700;color:#1a1a1a;margin:32px 0 10px;`,
  blockquote: `margin:30px 0;padding:4px 0 4px 26px;border-left:3px solid ${ACCENT};font-family:${SERIF};font-size:23px;line-height:1.45;font-style:italic;color:#1a1a1a;`,
  ul: "margin:0 0 20px;padding-left:22px;",
  ol: "margin:0 0 20px;padding-left:22px;",
  li: "margin:0 0 10px;line-height:1.7;color:#2b2b2b;",
  strong: "font-weight:700;color:#111;",
  b: "font-weight:700;color:#111;",
  a: `color:${ACCENT};text-decoration:underline;`,
};

/** Give bare prose tags the article's inline style (no-op when styled). */
export function styleBareProse(html: string): string {
  let h = html;
  for (const [tag, style] of Object.entries(PROSE_STYLES)) {
    const re = new RegExp(`<${tag}(\\s[^>]*)?>`, "gi");
    h = h.replace(re, (m, attrs: string | undefined) => {
      const a = attrs ?? "";
      if (/\sstyle\s*=/i.test(a)) return m;
      return `<${tag}${a} style="${style}">`;
    });
  }
  return h;
}

/** Drop the empty blocks contentEditable leaves behind (`<p><br></p>`). */
function dropEmptyBlocks(html: string): string {
  return html.replace(
    /<(p|h[1-6]|li|blockquote)\b[^>]*>(?:\s|&nbsp;|<br\s*\/?>)*<\/\1>/gi,
    "",
  ).replace(/<(ul|ol)\b[^>]*>\s*<\/\1>/gi, "");
}

const SENTINEL = (i: number) => `\u0000DBLOCK${i}\u0000`;
const SENTINEL_RE = /\u0000DBLOCK(\d+)\u0000/g;

/**
 * Rebuild the full article body from the edited editor HTML. Placeholders are
 * replaced by the ORIGINAL locked blocks; missing ones are re-inserted after
 * their nearest surviving predecessor (or at the top); duplicates and unknown
 * placeholders are dropped. Tidy + restyle only ever touch the prose.
 */
export function mergeEdited(
  editedHtml: string,
  parts: ManualEditParts,
  opts: { replacements?: Record<number, string> } = {},
): ManualEditMerge {
  // A rebuilt block (edited text fields, a refreshed table of contents, a
  // swapped product) stands in for its original; every other block is verbatim.
  const locks = parts.locks.map((l, k) => opts.replacements?.[k] ?? l);
  const seen = new Set<number>();

  // 1. Swap every placeholder (wherever the browser left it) for a sentinel.
  let out = "";
  let i = 0;
  const openRe = new RegExp(`<div\\b[^>]*\\s${LOCK_ATTR}="(\\d+)"[^>]*>`, "gi");
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(editedHtml))) {
    const start = m.index;
    const afterOpen = start + m[0].length;
    const close = findElementEnd(editedHtml, "div", afterOpen);
    const end = close ? close.end : editedHtml.length;
    const idx = Number(m[1]);
    out += editedHtml.slice(i, start);
    if (Number.isInteger(idx) && idx >= 0 && idx < locks.length && !seen.has(idx)) {
      seen.add(idx);
      out += SENTINEL(idx);
    }
    i = end;
    openRe.lastIndex = end;
  }
  out += editedHtml.slice(i);

  // 2. Tidy + restyle the prose (locked blocks are sentinels here, untouched).
  out = dropEmptyBlocks(out);
  if (parts.styled) out = styleBareProse(out);

  // 3. Put back any locked block that went missing, in its original order.
  let restored = 0;
  for (let k = 0; k < locks.length; k++) {
    if (seen.has(k)) continue;
    let prev = -1;
    for (let j = k - 1; j >= 0; j--) {
      if (seen.has(j)) {
        prev = j;
        break;
      }
    }
    if (prev < 0) {
      out = SENTINEL(k) + out;
    } else {
      const at = out.indexOf(SENTINEL(prev)) + SENTINEL(prev).length;
      out = out.slice(0, at) + SENTINEL(k) + out.slice(at);
    }
    seen.add(k);
    restored++;
  }

  // 4. Sentinels → the original blocks, byte for byte.
  const inner = out.replace(SENTINEL_RE, (_s, n: string) => locks[Number(n)] ?? "");
  return {
    html: parts.prefix + parts.rootOpen + inner + parts.rootClose + parts.suffix,
    restored,
  };
}

// ---------------------------------------------------------------------------
// Hero image swap (the image step). Re-rendering from the generator doc would
// throw away every hand edit, so the new hero goes INTO the stored body: the
// existing top image is repointed (and the JSON-LD image with it), or, when the
// article has none yet, the renderer's exact <img> line is inserted first.
// ---------------------------------------------------------------------------

function escAttr(s: string): string {
  return (s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Point every JSON-LD BlogPosting / Recipe `image` at `url`. Unparseable → as is. */
function setJsonLdImage(html: string, url: string): string {
  return html.replace(
    /(<script\b[^>]*type="application\/ld\+json"[^>]*>)([\s\S]*?)(<\/script>)/i,
    (whole, open: string, json: string, close: string) => {
      try {
        const data = JSON.parse(json) as { "@graph"?: Array<Record<string, unknown>> };
        for (const g of data["@graph"] ?? []) {
          if (g["@type"] === "BlogPosting" || g["@type"] === "Recipe") g.image = url;
        }
        return `${open}\n${JSON.stringify(data, null, 2)}\n  ${close}`;
      } catch {
        return whole;
      }
    },
  );
}

/**
 * Put `heroUrl` into the article as its top image without touching anything
 * else. Returns null when the body has no recognisable article root (the
 * caller then falls back to a full re-render).
 */
export function setHeroImage(body: string, heroUrl: string, alt: string): string | null {
  const top = topLevelNodes(body ?? "");
  const rootIdx = findRoot(top);
  if (rootIdx < 0) return null;
  const root = top[rootIdx] as Extract<Node, { kind: "element" }>;
  const kids = topLevelNodes(root.inner);
  const first = kids.find((k) => !(k.kind === "text" && !k.outer.trim()));
  const imgLine = `<img src="${escAttr(heroUrl)}" alt="${escAttr(alt)}" style="width:100%;height:auto;display:block;border-radius:10px;margin:0 0 20px;">`;

  let inner: string;
  if (first && first.kind === "element" && first.tag === "img") {
    const src = /\ssrc="([^"]*)"/i.exec(first.openTag)?.[1] ?? "";
    const swapped = src
      ? first.openTag.replace(`src="${src}"`, `src="${escAttr(heroUrl)}"`)
      : imgLine;
    inner = kids.map((k) => (k === first ? swapped : k.outer)).join("");
  } else {
    inner = `\n\n  ${imgLine}${root.inner}`;
  }
  const before = top.slice(0, rootIdx).map((n) => n.outer).join("");
  const after = top.slice(rootIdx + 1).map((n) => n.outer).join("");
  return before + root.openTag + inner + root.closeTag + setJsonLdImage(after, heroUrl);
}

// ---------------------------------------------------------------------------
// Editable parts of locked blocks. The block stays locked as a whole (layout,
// prices, links, images are never typed into), but its TEXT fields can be
// edited in place: table cells, a product card's „Най-добър за…“ line, a
// recipe's name, ingredients and steps. The table of contents follows the
// headings. Only blocks whose text actually changed are rebuilt; every other
// block goes back byte for byte.
// ---------------------------------------------------------------------------

export type LockKind = "cover" | "toc" | "table" | "product" | "recipe" | "trust" | "hidden" | "other";

/** What a locked block is, from the renderer's markup (blog-generate.ts). */
export function classifyLock(html: string): LockKind {
  const h = (html ?? "").trimStart();
  if (/^<(script|style|link|meta)\b/i.test(h)) return "hidden";
  if (/^<img\b/i.test(h)) return "cover";
  if (/^<nav\b/i.test(h)) return "toc";
  if (/^<table\b/i.test(h) && !/^<table\b[^>]*role="presentation"/i.test(h)) return "table";
  if (/^<div\b/i.test(h)) {
    if (/Купи сега/.test(h) && /<img\b/i.test(h)) return "product";
    if (/>Рецепта</.test(h)) return "recipe";
    if (/Защо да ни вярвате/.test(h)) return "trust";
  }
  return "other";
}

/** CSS selector (inside the block) of the text fields a person may edit. */
export const LEAF_SELECTORS: Partial<Record<LockKind, string>> = {
  table: "th, td",
  product: 'span[style*="text-transform:uppercase"][style*="border-radius:999px"]',
  recipe: 'div[style*="font-size:28px"], td[style*="color:#e9e1d2"]',
};

const INLINE_KEEP = new Set(["strong", "b", "em", "i", "br"]);

/** A typed-in field → safe inline HTML: text plus bold/italic/line breaks only. */
export function cleanInline(html: string): string {
  return (html ?? "")
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<\/?([a-zA-Z][\w-]*)\b[^>]*>/g, (tag, name: string) => {
      const n = name.toLowerCase();
      if (!INLINE_KEEP.has(n)) return "";
      if (n === "br") return "<br>";
      return tag.startsWith("</") ? `</${n}>` : `<${n}>`;
    })
    .replace(/(?:<br>\s*)+$/i, "")
    .trim();
}

/** A product card's „Най-добър за…“ tag inner HTML from what was typed. */
export function bestForInner(typed: string): string {
  const text = cleanInline(typed)
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/^[\s\u00a0\u2605]+/, "")
    .trim();
  return `&#9733;&nbsp;${escAttr(text)}`;
}

const TOC_SERIF = "'Merriweather', Georgia, 'Times New Roman', serif";

/** The table of contents for these headings, in the renderer's exact markup. */
export function buildToc(items: Array<{ id: string; text: string }>): string {
  const rows = items
    .map(
      (h, i) =>
        `      <tr>
        <td style="vertical-align:top;color:#8a6528;font-family:${TOC_SERIF};font-weight:700;font-size:14px;padding:0 12px 9px 0;">${String(i + 1).padStart(2, "0")}</td>
        <td style="vertical-align:top;padding:0 0 9px;"><a href="#${h.id}" style="color:#2a2a2a;text-decoration:none;font-size:15px;">${escAttr(h.text)}</a></td>
      </tr>`,
    )
    .join("\n");
  return `<nav style="background:#fbf9f5;border:1px solid #efece4;border-radius:14px;padding:22px 26px;margin:28px 0;">
    <div style="font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#666666;margin-bottom:14px;">Съдържание</div>
    <table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
${rows}
    </table>
  </nav>`;
}
