"use client";

/**
 * The blog article editor: the article itself, always open for typing.
 *
 * The article renders in a white iframe with `sandbox="allow-same-origin"`
 * (still NO scripts) so this component can make its root contentEditable and
 * drive the formatting commands. The operator never sees or types markup.
 *
 * What can be typed into (see src/lib/blog-manual-edit.ts):
 *  - all prose: paragraphs, headings, lists, quotes;
 *  - the TEXT fields of locked blocks: table cells, a product card's
 *    „Най-добър за…“ line, a recipe's name, ingredients and steps.
 * Everything else in those blocks (layout, photos, prices, links) stays locked;
 * the table of contents follows the headings by itself; a product can be
 * swapped for another catalog product (its card is rendered server-side from
 * our catalog, so prices and links stay real). Untouched blocks go back byte
 * for byte; a touched one is rebuilt from its text fields.
 *
 * The parent owns saving: it is told when something changed (`onChange`) and
 * reads the rebuilt body through the imperative handle (`getHtml`). Saves go
 * through the same PATCH /api/blog/[id] (server sanitiser) as everything else.
 */
import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import {
  LEAF_SELECTORS,
  LOCK_ATTR,
  LOCK_HIDDEN_ATTR,
  PROSE_STYLES,
  bestForInner,
  buildToc,
  classifyLock,
  cleanInline,
  mergeEdited,
  splitForEditing,
  type LockKind,
} from "@/lib/blog-manual-edit";
import { slugify } from "@/lib/blog-standard";

const ROOT_ATTR = "data-db-root";
const KIND_ATTR = "data-db-kind";
const LEAF_ATTR = "data-db-leaf";
const STYLE_ATTR = "data-db-style";

/** Editor-only CSS inside the iframe (never saved: it lives in <head>). */
const EDITOR_CSS = `
html,body{margin:0;background:#fff}
body{font-family:-apple-system,Segoe UI,Arial,sans-serif;padding:24px 28px 80px;-webkit-text-size-adjust:100%}
@media (max-width:640px){body{padding:14px 14px 60px}}
[${ROOT_ATTR}]{outline:none;caret-color:#c63d12;min-height:240px;overflow-wrap:anywhere}
[${ROOT_ATTR}] a{cursor:text}
[${LOCK_ATTR}]{cursor:default;user-select:none;-webkit-user-select:none;border-radius:12px;outline:1px dashed rgba(138,101,40,.45);outline-offset:4px;margin:14px 0;padding-top:2px}
[${LOCK_ATTR}]::before{display:block;width:max-content;max-width:100%;margin:0 0 6px auto;font:600 10px/1.3 -apple-system,Segoe UI,Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#8a6528;background:#fbf9f5;border:1px solid #ecdcbf;border-radius:999px;padding:4px 9px;content:"Не се редактира тук"}
[${KIND_ATTR}="table"]::before{content:"Таблица: пиши направо в клетките"}
[${KIND_ATTR}="product"]::before{content:"Продукт: цената и линкът идват от магазина"}
[${KIND_ATTR}="recipe"]::before{content:"Рецепта: пиши в името, съставките и стъпките"}
[${KIND_ATTR}="toc"]::before{content:"Съдържание: обновява се само от заглавията"}
[${KIND_ATTR}="cover"]::before{content:"Корица: смени я от бутона „Смени корицата“"}
[${KIND_ATTR}="trust"]::before{content:"Стандартен текст на магазина"}
[${KIND_ATTR}].db-active{outline:2px solid #c2410c}
[${LEAF_ATTR}]{cursor:text;user-select:text;-webkit-user-select:text;outline:1px dashed rgba(194,65,12,.35);outline-offset:1px;border-radius:3px}
[${LEAF_ATTR}]:hover{background:rgba(194,65,12,.05)}
[${LEAF_ATTR}]:focus{outline:2px solid #c2410c;background:#fff8f3}
[${LOCK_HIDDEN_ATTR}]{display:none}
`;

function editorDoc(prefix: string, rootOpen: string, inner: string, rootClose: string): string {
  const open = rootOpen
    ? rootOpen.replace(/^<div\b/i, `<div ${ROOT_ATTR}="" contenteditable="true"`)
    : `<div ${ROOT_ATTR}="" contenteditable="true">`;
  const close = rootOpen ? rootClose : "</div>";
  return (
    "<!doctype html><html lang='bg'><head><meta charset='utf-8'>" +
    "<meta name='viewport' content='width=device-width,initial-scale=1'>" +
    `<style>${EDITOR_CSS}</style></head><body>` +
    prefix +
    open +
    inner +
    close +
    "</body></html>"
  );
}

type ToolState = {
  bold: boolean;
  italic: boolean;
  block: string; // "p" | "h2" | "h3" | ...
  ul: boolean;
  ol: boolean;
  link: boolean;
  /** Caret is inside a table cell / card / recipe field: inline tools only. */
  inLeaf: boolean;
};

const EMPTY_STATE: ToolState = { bold: false, italic: false, block: "", ul: false, ol: false, link: false, inLeaf: false };

/** The locked block the person is on (clicked or has the caret in). */
type ActiveBlock = { index: number; kind: LockKind; inCell: boolean } | null;

export type ArticleEditorHandle = {
  /** The full article body as it should be saved now (null until loaded). */
  getHtml: () => string | null;
  /** Put a new block (e.g. a swapped product card) in place of locked block `index`. */
  replaceBlock: (index: number, html: string) => void;
};

/** http(s), mailto, tel, site-relative or bare-domain → a safe href, else null. */
function normalizeHref(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (/^(https?:\/\/|mailto:|tel:|\/|#)/i.test(v)) return v;
  if (/^[\w-]+(\.[\w-]+)+(\/|$)/.test(v)) return `https://${v}`;
  return null;
}

/** Toolbar button. mousedown is cancelled so focus (and the selection) stays
 *  in the article while the command runs. */
function Tool({
  label,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-md text-cream-muted transition-colors duration-200 hover:bg-surface-2 hover:text-cream focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/30 disabled:pointer-events-none disabled:opacity-40 aria-pressed:bg-brass/10 aria-pressed:text-brass-strong lg:size-8 [&_svg]:size-4"
    >
      {children}
    </button>
  );
}

function Sep() {
  // Hidden on phones, where the toolbar wraps and a divider would dangle at a row end.
  return <span aria-hidden className="mx-0.5 hidden h-6 w-px shrink-0 bg-line sm:block" />;
}

/** Visible heading list (id + text) of the prose, for the table of contents. */
function proseHeadings(root: HTMLElement): HTMLHeadingElement[] {
  return Array.from(root.querySelectorAll<HTMLHeadingElement>("h2")).filter(
    (h) => !h.closest(`[${LOCK_ATTR}]`) && (h.textContent ?? "").trim() !== "",
  );
}
function headingKey(root: HTMLElement): string {
  return JSON.stringify(proseHeadings(root).map((h) => [h.id, (h.textContent ?? "").trim()]));
}

export const ManualArticleEditor = React.forwardRef<
  ArticleEditorHandle,
  {
    body: string;
    title: string;
    /** Read-only moments (a save of the whole article, publishing). */
    disabled?: boolean;
    onChange: () => void;
    /** „Смени продукта“ on product block `index` (its current tag text and rank). */
    onSwapProduct?: (index: number, bestFor: string, rank: number) => void;
    /** „Смени корицата“ (shown when the cover is selected), null = not allowed here. */
    onChangeCover?: (() => void) | null;
  }
>(function ManualArticleEditor({ body, title, disabled = false, onChange, onSwapProduct, onChangeCover }, ref) {
  // Split once per mount: the body at open time is the baseline. The parent
  // remounts this editor (new key) when the article changes from elsewhere.
  const [baseline] = React.useState(body);
  const split = React.useMemo(() => splitForEditing(baseline), [baseline]);
  const kinds = React.useMemo(() => split.parts.locks.map((l) => classifyLock(l)), [split]);
  const srcDoc = React.useMemo(
    () => editorDoc(split.parts.prefix, split.parts.rootOpen, split.editorHtml, split.parts.rootClose),
    [split],
  );

  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const rootRef = React.useRef<HTMLElement | null>(null);
  const savedRange = React.useRef<Range | null>(null);
  const lastLockToast = React.useRef(0);
  const touched = React.useRef<Set<number>>(new Set());
  const initialHeadings = React.useRef<string>("");
  const onChangeRef = React.useRef(onChange);
  onChangeRef.current = onChange;
  const [ready, setReady] = React.useState(false);
  const [tools, setTools] = React.useState<ToolState>(EMPTY_STATE);
  const [active, setActive] = React.useState<ActiveBlock>(null);
  const [linkOpen, setLinkOpen] = React.useState(false);
  const [linkValue, setLinkValue] = React.useState("");
  const [linkError, setLinkError] = React.useState<string | null>(null);
  const linkInputId = React.useId();
  const hintId = React.useId();

  const changed = React.useCallback(() => onChangeRef.current(), []);

  const doc = () => frameRef.current?.contentDocument ?? null;

  /** Mark the typeable text fields of one locked block element. */
  const markLeaves = React.useCallback((lockEl: Element, kind: LockKind) => {
    lockEl.setAttribute(KIND_ATTR, kind);
    // Remember every original inline style: typing makes the browser rewrite a
    // field's style ("color:#e9e1d2" -> "color: rgb(233, 225, 210)"), and the
    // field finders (LEAF_SELECTORS) match the original text, so a rewritten
    // style would make the field un-typeable the next time the article opens.
    lockEl.querySelectorAll("[style]").forEach((n) => {
      if (!n.hasAttribute(STYLE_ATTR)) n.setAttribute(STYLE_ATTR, n.getAttribute("style") ?? "");
    });
    const sel = LEAF_SELECTORS[kind];
    if (!sel) return;
    lockEl.querySelectorAll<HTMLElement>(sel).forEach((leaf) => {
      leaf.setAttribute("contenteditable", "true");
      leaf.setAttribute(LEAF_ATTR, "");
      leaf.setAttribute("spellcheck", "true");
    });
  }, []);

  const refreshTools = React.useCallback(() => {
    const d = frameRef.current?.contentDocument;
    if (!d) return;
    const at = d.getSelection()?.anchorNode ?? null;
    const atEl = at && (at.nodeType === 1 ? (at as Element) : at.parentElement);
    const root = rootRef.current;
    if (!atEl || !root?.contains(atEl)) {
      setTools(EMPTY_STATE);
      return;
    }
    const lockEl = atEl.closest(`[${LOCK_ATTR}]`);
    const leaf = atEl.closest(`[${LEAF_ATTR}]`);
    if (lockEl) {
      const index = Number(lockEl.getAttribute(LOCK_ATTR));
      setActive({ index, kind: kinds[index] ?? "other", inCell: !!leaf });
    }
    if (lockEl && !leaf) {
      setTools(EMPTY_STATE);
      return;
    }
    if (!lockEl) setActive(null);
    const q = (cmd: string) => {
      try {
        return d.queryCommandState(cmd);
      } catch {
        return false;
      }
    };
    let block = "";
    try {
      block = String(d.queryCommandValue("formatBlock") || "").toLowerCase().replace(/[<>]/g, "");
    } catch {
      block = "";
    }
    setTools({
      bold: q("bold"),
      italic: q("italic"),
      block,
      ul: q("insertUnorderedList"),
      ol: q("insertOrderedList"),
      link: !!atEl.closest("a"),
      inLeaf: !!leaf,
    });
  }, [kinds]);

  const lockToast = React.useCallback(() => {
    const now = Date.now();
    if (now - lastLockToast.current < 2500) return;
    lastLockToast.current = now;
    toast.info("Снимките, цените и оформлението на блоковете с пунктир не се пипат. Текстът в тях се пише направо.");
  }, []);

  // Highlight the selected locked block (editor-only class, never saved).
  React.useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.querySelectorAll(".db-active").forEach((n) => n.classList.remove("db-active"));
    if (active) root.querySelector(`[${LOCK_ATTR}="${active.index}"]`)?.classList.add("db-active");
  }, [active]);

  /** Wire up the iframe document once it has loaded. */
  const onFrameLoad = React.useCallback(() => {
    const d = frameRef.current?.contentDocument;
    if (!d) return;
    const root = d.querySelector<HTMLElement>(`[${ROOT_ATTR}]`);
    if (!root) return;
    rootRef.current = root;
    try {
      d.execCommand("defaultParagraphSeparator", false, "p");
      d.execCommand("styleWithCSS", false, "false");
    } catch {
      /* older engines: defaults are fine */
    }

    root.querySelectorAll(`[${LOCK_ATTR}]`).forEach((el) => {
      const i = Number(el.getAttribute(LOCK_ATTR));
      markLeaves(el, kinds[i] ?? "other");
    });
    initialHeadings.current = headingKey(root);

    const locks = () => Array.from(root.querySelectorAll(`[${LOCK_ATTR}]`));
    const leafOf = (n: Node | null) => {
      const el = n && (n.nodeType === 1 ? (n as Element) : n.parentElement);
      return el?.closest(`[${LEAF_ATTR}]`) ?? null;
    };
    /** A range that stays inside ONE text field is fine; anything else that
     *  touches a locked block would eat structure. */
    const touchesLock = (r: Range) => {
      const leaf = leafOf(r.startContainer);
      if (leaf && leaf === leafOf(r.endContainer)) return false;
      if (r.collapsed) {
        // A caret in a locked block but outside its text fields: no typing there.
        const at = r.startContainer.nodeType === 1 ? (r.startContainer as Element) : r.startContainer.parentElement;
        return !!at?.closest(`[${LOCK_ATTR}]`);
      }
      return locks().some((l) => r.intersectsNode(l));
    };

    root.addEventListener("beforeinput", (e: InputEvent) => {
      if (!/^(delete|insert|format)/.test(e.inputType)) return;
      const sel = d.getSelection();
      const r0 = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
      // Enter inside a table cell / card field = a line break, never a new block.
      if (e.inputType === "insertParagraph" && r0 && leafOf(r0.startContainer)) {
        e.preventDefault();
        d.execCommand("insertLineBreak");
        return;
      }
      const ranges: Range[] = [];
      for (const sr of e.getTargetRanges?.() ?? []) {
        const r = d.createRange();
        r.setStart(sr.startContainer, sr.startOffset);
        r.setEnd(sr.endContainer, sr.endOffset);
        ranges.push(r);
      }
      if (r0) ranges.push(r0);
      if (ranges.some(touchesLock)) {
        e.preventDefault();
        lockToast();
      }
    });
    root.addEventListener("input", (e) => {
      const lockEl = (e.target as Element | null)?.closest?.(`[${LOCK_ATTR}]`);
      if (lockEl) touched.current.add(Number(lockEl.getAttribute(LOCK_ATTR)));
      changed();
      refreshTools();
    });
    // Paste = plain text only (no Word/Docs markup sneaking in).
    root.addEventListener("paste", (e: ClipboardEvent) => {
      e.preventDefault();
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!text) return;
      const sel = d.getSelection();
      if (sel && sel.rangeCount > 0 && touchesLock(sel.getRangeAt(0))) {
        lockToast();
        return;
      }
      d.execCommand("insertText", false, text);
    });
    // Pressing on a locked part (a photo, a price, a product name) selects the
    // block for its buttons. The browser would otherwise drop the caret next to
    // the block (which un-selects it) or keep it where it was, so stray typing
    // would land somewhere off-screen. No caret = typing goes nowhere.
    root.addEventListener("mousedown", (e) => {
      const t = e.target as Element | null;
      const lockEl = t?.closest?.(`[${LOCK_ATTR}]`);
      if (!lockEl || t?.closest(`[${LEAF_ATTR}]`)) return;
      e.preventDefault();
      // Also release focus: a still-focused text field (say a recipe cell typed
      // into a moment ago) would take the next keystrokes even with no caret.
      (d.activeElement as HTMLElement | null)?.blur?.();
      d.getSelection()?.removeAllRanges();
      const index = Number(lockEl.getAttribute(LOCK_ATTR));
      setActive({ index, kind: kinds[index] ?? "other", inCell: false });
    });
    root.addEventListener("click", (e) => {
      const t = e.target as Element | null;
      // A link inside the editor (e.g. „Купи сега“) must never navigate the article frame away.
      if (t?.closest?.("a")) e.preventDefault();
      const lockEl = t?.closest?.(`[${LOCK_ATTR}]`);
      if (!lockEl) return;
      const index = Number(lockEl.getAttribute(LOCK_ATTR));
      setActive({ index, kind: kinds[index] ?? "other", inCell: !!t?.closest(`[${LEAF_ATTR}]`) });
    });
    // Typing with no caret (after pressing on a locked part): say why nothing happens.
    d.addEventListener("keydown", (e) => {
      const sel = d.getSelection();
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && (!sel || sel.rangeCount === 0)) lockToast();
    });
    // No dragging blocks or images around.
    root.addEventListener("dragstart", (e) => e.preventDefault());
    root.addEventListener("drop", (e) => e.preventDefault());
    d.addEventListener("selectionchange", refreshTools);
    d.addEventListener("keyup", refreshTools);
    setReady(true);
  }, [changed, kinds, lockToast, markLeaves, refreshTools]);

  /** Rebuild the full body from the editor right now. */
  const getHtml = React.useCallback((): string | null => {
    const root = rootRef.current;
    if (!root) return null;
    const replacements: Record<number, string> = {};

    // Table of contents follows the headings (only when they changed).
    const tocIdx = kinds.indexOf("toc");
    if (tocIdx >= 0 && headingKey(root) !== initialHeadings.current) {
      const used = new Set<string>();
      const items = proseHeadings(root).map((h) => {
        const text = (h.textContent ?? "").trim();
        let id = h.id || `s-${slugify(text)}`;
        while (used.has(id)) id = `${id}-2`;
        used.add(id);
        if (h.id !== id) h.id = id;
        return { id, text };
      });
      replacements[tocIdx] = buildToc(items);
    }

    // Locked blocks whose text fields were edited (or swapped) are rebuilt.
    for (const i of touched.current) {
      const el = root.querySelector(`[${LOCK_ATTR}="${i}"]`);
      if (!el) continue;
      const clone = el.cloneNode(true) as HTMLElement;
      clone.querySelectorAll(`[${LEAF_ATTR}]`).forEach((leaf) => {
        leaf.innerHTML = kinds[i] === "product" ? bestForInner(leaf.innerHTML) : cleanInline(leaf.innerHTML);
        leaf.removeAttribute(LEAF_ATTR);
        leaf.removeAttribute("contenteditable");
        leaf.removeAttribute("spellcheck");
      });
      clone.querySelectorAll("[contenteditable]").forEach((n) => n.removeAttribute("contenteditable"));
      clone.querySelectorAll(`[${STYLE_ATTR}]`).forEach((n) => {
        n.setAttribute("style", n.getAttribute(STYLE_ATTR) ?? "");
        n.removeAttribute(STYLE_ATTR);
      });
      clone.querySelectorAll(".db-active").forEach((n) => n.classList.remove("db-active"));
      replacements[i] = clone.innerHTML.trim();
    }
    return mergeEdited(root.innerHTML, split.parts, { replacements }).html;
  }, [kinds, split]);

  const replaceBlock = React.useCallback(
    (index: number, html: string) => {
      const el = rootRef.current?.querySelector(`[${LOCK_ATTR}="${index}"]`);
      if (!el) return;
      el.innerHTML = html;
      markLeaves(el, kinds[index] ?? "other");
      touched.current.add(index);
      changed();
    },
    [changed, kinds, markLeaves],
  );

  React.useImperativeHandle(ref, () => ({ getHtml, replaceBlock }), [getHtml, replaceBlock]);

  /** Keep the selection inside the article before running a command. */
  const focusEditor = () => {
    const d = doc();
    const root = rootRef.current;
    if (!d || !root) return null;
    frameRef.current?.contentWindow?.focus();
    const sel = d.getSelection();
    if (savedRange.current && sel) {
      sel.removeAllRanges();
      sel.addRange(savedRange.current);
      savedRange.current = null;
    } else if (sel && (sel.rangeCount === 0 || !root.contains(sel.anchorNode))) {
      const r = d.createRange();
      r.selectNodeContents(root);
      r.collapse(false);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    return d;
  };

  /** The block element around the caret, inside editable prose. */
  const caretBlock = (d: Document, selector: string): HTMLElement | null => {
    const node = d.getSelection()?.anchorNode ?? null;
    const el = node && (node.nodeType === 1 ? (node as Element) : node.parentElement);
    const hit = el?.closest<HTMLElement>(selector) ?? null;
    return hit && rootRef.current?.contains(hit) && !hit.closest(`[${LOCK_ATTR}]`) ? hit : null;
  };

  /** New/converted blocks get the article's own inline style (when it has one). */
  const restyle = (el: HTMLElement | null) => {
    if (!el || !split.parts.styled) return;
    const tag = el.tagName.toLowerCase();
    if (PROSE_STYLES[tag]) el.setAttribute("style", PROSE_STYLES[tag]);
    if (tag === "ul" || tag === "ol") {
      el.querySelectorAll<HTMLElement>(":scope > li").forEach((li) => li.setAttribute("style", PROSE_STYLES.li));
    }
  };

  const noteTouchAtCaret = (d: Document) => {
    const node = d.getSelection()?.anchorNode ?? null;
    const el = node && (node.nodeType === 1 ? (node as Element) : node.parentElement);
    const lockEl = el?.closest(`[${LOCK_ATTR}]`);
    if (lockEl) touched.current.add(Number(lockEl.getAttribute(LOCK_ATTR)));
  };

  const run = (cmd: string, value?: string) => {
    const d = focusEditor();
    if (!d) return;
    try {
      d.execCommand(cmd, false, value);
    } catch {
      /* unsupported command: ignore */
    }
    noteTouchAtCaret(d);
    changed();
    refreshTools();
  };

  const setBlock = (tag: "h2" | "h3") => {
    const d = focusEditor();
    if (!d) return;
    const next = tools.block === tag ? "p" : tag;
    d.execCommand("formatBlock", false, `<${next}>`);
    restyle(caretBlock(d, next));
    changed();
    refreshTools();
  };

  const toggleList = (kind: "ul" | "ol") => {
    const d = focusEditor();
    if (!d) return;
    d.execCommand(kind === "ul" ? "insertUnorderedList" : "insertOrderedList");
    restyle(caretBlock(d, kind));
    changed();
    refreshTools();
  };

  /** Table rows: the row at the caret (header rows are never removed). */
  const caretRow = (): { tr: HTMLTableRowElement; table: HTMLTableElement; index: number } | null => {
    const d = doc();
    const node = d?.getSelection()?.anchorNode ?? null;
    const el = node && (node.nodeType === 1 ? (node as Element) : node.parentElement);
    const tr = el?.closest("tr") as HTMLTableRowElement | null;
    const lockEl = el?.closest(`[${LOCK_ATTR}]`);
    const table = tr?.closest("table") as HTMLTableElement | null;
    if (!tr || !table || !lockEl || kinds[Number(lockEl.getAttribute(LOCK_ATTR))] !== "table") return null;
    return { tr, table, index: Number(lockEl.getAttribute(LOCK_ATTR)) };
  };

  const addRow = () => {
    const at = caretRow();
    if (!at) {
      toast.info("Първо щракни в клетка на таблицата.");
      return;
    }
    const template = at.tr.querySelector("th")
      ? (at.table.querySelector("td")?.closest("tr") as HTMLTableRowElement | null) ?? at.tr
      : at.tr;
    const row = template.cloneNode(true) as HTMLTableRowElement;
    row.querySelectorAll("th, td").forEach((c) => {
      c.innerHTML = "";
    });
    at.tr.after(row);
    touched.current.add(at.index);
    changed();
  };

  const removeRow = () => {
    const at = caretRow();
    if (!at) {
      toast.info("Първо щракни в клетка на реда, който да махнеш.");
      return;
    }
    const bodyRows = Array.from(at.table.querySelectorAll("tr")).filter((r) => !r.querySelector("th"));
    if (at.tr.querySelector("th") || bodyRows.length <= 1) {
      toast.info("Заглавният ред и последният ред с данни остават.");
      return;
    }
    at.tr.remove();
    touched.current.add(at.index);
    changed();
  };

  const swapProduct = () => {
    if (!active || active.kind !== "product" || !onSwapProduct) return;
    const el = rootRef.current?.querySelector(`[${LOCK_ATTR}="${active.index}"]`);
    const tagText = (el?.querySelector(`[${LEAF_ATTR}]`)?.textContent ?? "").replace(/^[\s ★]+/, "").trim();
    const rank = Number(
      el?.querySelector<HTMLElement>('span[style*="border-radius:50%"]')?.textContent?.trim() ?? "1",
    );
    onSwapProduct(active.index, tagText, Number.isFinite(rank) && rank > 0 ? rank : 1);
  };

  const openLink = () => {
    const d = doc();
    const sel = d?.getSelection();
    if (!d || !sel || sel.rangeCount === 0 || !rootRef.current?.contains(sel.anchorNode)) {
      toast.info("Първо маркирай в статията текста, който да стане линк.");
      return;
    }
    savedRange.current = sel.getRangeAt(0).cloneRange();
    const a = caretBlock(d, "a") as HTMLAnchorElement | null;
    if (!a && sel.isCollapsed) {
      savedRange.current = null;
      toast.info("Първо маркирай в статията текста, който да стане линк.");
      return;
    }
    setLinkValue(a?.getAttribute("href") ?? "");
    setLinkError(null);
    setLinkOpen(true);
  };

  const applyLink = () => {
    const href = normalizeHref(linkValue);
    if (!href) {
      setLinkError("Въведи адрес, напр. https://drinkbring.com/...");
      return;
    }
    const d = focusEditor();
    if (!d) return;
    const existing = caretBlock(d, "a");
    if (existing) existing.setAttribute("href", href);
    else d.execCommand("createLink", false, href);
    if (split.parts.styled) {
      rootRef.current
        ?.querySelectorAll<HTMLElement>("a:not([style])")
        .forEach((a) => a.setAttribute("style", PROSE_STYLES.a));
    }
    setLinkOpen(false);
    changed();
    refreshTools();
  };

  const removeLink = () => {
    const d = focusEditor();
    if (!d) return;
    const a = caretBlock(d, "a");
    if (a) {
      const sel = d.getSelection();
      const r = d.createRange();
      r.selectNodeContents(a);
      sel?.removeAllRanges();
      sel?.addRange(r);
    }
    d.execCommand("unlink");
    setLinkOpen(false);
    changed();
    refreshTools();
  };

  const toolsOff = !ready || disabled;
  const blockOff = toolsOff || tools.inLeaf;

  return (
    <section aria-label="Статията" className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="sticky top-0 z-10 -mx-1 space-y-2 bg-ink-2/95 px-1 pb-1 pt-0.5 backdrop-blur-sm lg:static lg:bg-transparent lg:backdrop-blur-none">
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface p-1.5 shadow-[0_1px_2px_rgba(40,30,20,0.04)]">
          <div
            role="toolbar"
            aria-label="Форматиране"
            aria-describedby={hintId}
            className="flex flex-wrap items-center gap-0.5"
          >
            <Tool label="Удебелен" pressed={tools.bold} disabled={toolsOff} onClick={() => run("bold")}>
              <Icons.bold />
            </Tool>
            <Tool label="Курсив" pressed={tools.italic} disabled={toolsOff} onClick={() => run("italic")}>
              <Icons.italic />
            </Tool>
            <Sep />
            <Tool label="Заглавие (H2)" pressed={tools.block === "h2"} disabled={blockOff} onClick={() => setBlock("h2")}>
              <Icons.heading2 />
            </Tool>
            <Tool label="Подзаглавие (H3)" pressed={tools.block === "h3"} disabled={blockOff} onClick={() => setBlock("h3")}>
              <Icons.heading3 />
            </Tool>
            <Sep />
            <Tool label="Списък с точки" pressed={tools.ul} disabled={blockOff} onClick={() => toggleList("ul")}>
              <Icons.list />
            </Tool>
            <Tool label="Номериран списък" pressed={tools.ol} disabled={blockOff} onClick={() => toggleList("ol")}>
              <Icons.listOrdered />
            </Tool>
            <Sep />
            <Tool label="Линк" pressed={tools.link || linkOpen} disabled={blockOff} onClick={openLink}>
              <Icons.link />
            </Tool>
            <Tool label="Отмени последното" disabled={toolsOff} onClick={() => run("undo")}>
              <Icons.undo />
            </Tool>
          </div>

          {/* Actions for the selected block (a table, a product, the cover). */}
          <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
            {active?.kind === "table" ? (
              <>
                <Button variant="ghost" size="sm" disabled={toolsOff} onMouseDown={(e) => e.preventDefault()} onClick={addRow}>
                  <Icons.plus /> Ред
                </Button>
                <Button variant="ghost" size="sm" disabled={toolsOff} onMouseDown={(e) => e.preventDefault()} onClick={removeRow}>
                  <Icons.x /> Ред
                </Button>
              </>
            ) : null}
            {active?.kind === "product" && onSwapProduct ? (
              <Button variant="secondary" size="sm" disabled={toolsOff} onClick={swapProduct}>
                <Icons.refresh /> Смени продукта
              </Button>
            ) : null}
            {active?.kind === "cover" && onChangeCover ? (
              <Button variant="secondary" size="sm" disabled={toolsOff} onClick={onChangeCover}>
                <Icons.image /> Смени корицата
              </Button>
            ) : null}
          </div>
        </div>

        {linkOpen ? (
          <div className="rounded-xl border border-line bg-surface p-3">
            <label htmlFor={linkInputId} className="mb-1.5 block text-[11px] uppercase tracking-wider text-cream-faint">
              Адрес на линка
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id={linkInputId}
                type="url"
                inputMode="url"
                autoFocus
                value={linkValue}
                onChange={(e) => {
                  setLinkValue(e.target.value);
                  setLinkError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    applyLink();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    setLinkOpen(false);
                  }
                }}
                placeholder="https://drinkbring.com/..."
                aria-invalid={!!linkError}
                className="w-full min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-3 py-2 text-[13px] text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/30"
              />
              <div className="flex gap-2">
                <Button size="sm" onClick={applyLink} className="flex-1 sm:flex-none">
                  <Icons.check /> Добави
                </Button>
                {tools.link ? (
                  <Button variant="ghost" size="sm" onClick={removeLink} className="flex-1 sm:flex-none">
                    <Icons.unlink /> Махни
                  </Button>
                ) : null}
                <Button variant="ghost" size="sm" onClick={() => setLinkOpen(false)} className="flex-1 sm:flex-none">
                  Затвори
                </Button>
              </div>
            </div>
            {linkError ? (
              <p role="alert" className="mt-1.5 text-[11px] text-danger">
                {linkError}
              </p>
            ) : null}
          </div>
        ) : null}

        <p id={hintId} className="px-1 text-[11px] leading-relaxed text-cream-faint">
          Щракни където и да е в текста и пиши. В таблиците, рецептите и реда „Най-добър за“ също се пише.
          Снимките, цените и линковете към продуктите идват от магазина.
        </p>
      </div>

      <iframe
        ref={frameRef}
        srcDoc={srcDoc}
        // Same-origin so the dashboard can drive the editor; still no scripts,
        // forms, popups or navigation inside the article.
        sandbox="allow-same-origin"
        onLoad={onFrameLoad}
        title={`Статията: ${title}`}
        className="h-[70dvh] w-full shrink-0 rounded-lg border border-line bg-white lg:h-auto lg:min-h-[480px] lg:flex-1"
      />
    </section>
  );
});
