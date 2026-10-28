"use client";

/**
 * „Редактирай ръчно“ — direct WYSIWYG editing of a blog article, for the small
 * fixes that don't deserve an AI rewrite: change a word, fix a sentence,
 * delete a paragraph.
 *
 * The article renders in the same white iframe as the preview, but with
 * `sandbox="allow-same-origin"` (still NO scripts) so this component can make
 * its root contentEditable and drive the formatting commands. The operator
 * never sees or types markup: the raw-HTML editor stays removed.
 *
 * Structure safety (see src/lib/blog-manual-edit.ts): the cover, table of
 * contents, product and recipe cards, trust block, font links and JSON-LD are
 * locked placeholders (contenteditable=false, dashed outline). Deleting across
 * them is blocked live, and on save every locked block is swapped back for the
 * original, byte for byte (re-inserted if it somehow went missing). The parent
 * saves the result through the same PATCH /api/blog/[id] (server sanitiser) as
 * every other editor save.
 */
import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import {
  LOCK_ATTR,
  LOCK_HIDDEN_ATTR,
  PROSE_STYLES,
  mergeEdited,
  splitForEditing,
} from "@/lib/blog-manual-edit";

const ROOT_ATTR = "data-db-root";

/** Editor-only CSS inside the iframe (never saved: it lives in <head>). */
const EDITOR_CSS = `
html,body{margin:0;background:#fff}
body{font-family:-apple-system,Segoe UI,Arial,sans-serif;padding:20px;-webkit-text-size-adjust:100%}
@media (max-width:640px){body{padding:14px}}
[${ROOT_ATTR}]{outline:none;caret-color:#c63d12;min-height:240px;overflow-wrap:anywhere}
[${ROOT_ATTR}] a{cursor:text}
[${LOCK_ATTR}]{cursor:default;user-select:none;-webkit-user-select:none;border-radius:12px;outline:1px dashed rgba(138,101,40,.55);outline-offset:4px;margin:14px 0;padding-top:2px}
[${LOCK_ATTR}]::before{content:"Не се редактира тук";display:block;width:max-content;margin:0 0 6px auto;font:600 10px/1 -apple-system,Segoe UI,Arial,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#8a6528;background:#fbf9f5;border:1px solid #ecdcbf;border-radius:999px;padding:4px 8px}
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
};

const EMPTY_STATE: ToolState = { bold: false, italic: false, block: "", ul: false, ol: false, link: false };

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

export function ManualArticleEditor({
  body,
  title,
  saving,
  onSave,
  onCancel,
  onDirtyChange,
}: {
  body: string;
  title: string;
  saving: boolean;
  /** Persist the full rebuilt body. Resolves true when the server stored it. */
  onSave: (html: string, restoredBlocks: number) => Promise<boolean>;
  onCancel: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  // Split once per editing session: the body at open time is the baseline. A
  // background refresh of the post must not reload the iframe mid-edit.
  const [baseline] = React.useState(body);
  const split = React.useMemo(() => splitForEditing(baseline), [baseline]);
  const srcDoc = React.useMemo(
    () => editorDoc(split.parts.prefix, split.parts.rootOpen, split.editorHtml, split.parts.rootClose),
    [split],
  );

  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const rootRef = React.useRef<HTMLElement | null>(null);
  const savedRange = React.useRef<Range | null>(null);
  const lastLockToast = React.useRef(0);
  const [ready, setReady] = React.useState(false);
  const [dirty, setDirty] = React.useState(false);
  const [tools, setTools] = React.useState<ToolState>(EMPTY_STATE);
  const [linkOpen, setLinkOpen] = React.useState(false);
  const [linkValue, setLinkValue] = React.useState("");
  const [linkError, setLinkError] = React.useState<string | null>(null);
  const linkInputId = React.useId();
  const hintId = React.useId();

  const markDirty = React.useCallback(() => setDirty(true), []);
  React.useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  React.useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  // Closing the tab / reloading with unsaved edits asks first.
  React.useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const doc = () => frameRef.current?.contentDocument ?? null;

  const refreshTools = React.useCallback(() => {
    const d = frameRef.current?.contentDocument;
    if (!d) return;
    // Only a caret inside editable prose has a formatting state to show.
    const at = d.getSelection()?.anchorNode ?? null;
    const atEl = at && (at.nodeType === 1 ? (at as Element) : at.parentElement);
    if (!atEl || !rootRef.current?.contains(atEl) || atEl.closest(`[${LOCK_ATTR}]`)) {
      setTools(EMPTY_STATE);
      return;
    }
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
    const anchor = d.getSelection()?.anchorNode ?? null;
    const el = anchor && (anchor.nodeType === 1 ? (anchor as Element) : anchor.parentElement);
    setTools({
      bold: q("bold"),
      italic: q("italic"),
      block,
      ul: q("insertUnorderedList"),
      ol: q("insertOrderedList"),
      link: !!el?.closest("a"),
    });
  }, []);

  const lockToast = React.useCallback(() => {
    const now = Date.now();
    if (now - lastLockToast.current < 2500) return;
    lastLockToast.current = now;
    toast.info("Снимката, продуктите и другите блокове с пунктир не се променят тук.");
  }, []);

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

    const locks = () => Array.from(root.querySelectorAll(`[${LOCK_ATTR}]`));
    const touchesLock = (r: Range) => !r.collapsed && locks().some((l) => r.intersectsNode(l));

    // Block any delete/typing whose range would eat a locked block.
    root.addEventListener("beforeinput", (e: InputEvent) => {
      if (!/^(delete|insert)/.test(e.inputType)) return;
      const ranges: Range[] = [];
      for (const sr of e.getTargetRanges?.() ?? []) {
        const r = d.createRange();
        r.setStart(sr.startContainer, sr.startOffset);
        r.setEnd(sr.endContainer, sr.endOffset);
        ranges.push(r);
      }
      const sel = d.getSelection();
      if (sel && sel.rangeCount > 0) ranges.push(sel.getRangeAt(0));
      if (ranges.some(touchesLock)) {
        e.preventDefault();
        lockToast();
      }
    });
    root.addEventListener("input", () => {
      markDirty();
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
    // No dragging blocks or images around.
    root.addEventListener("dragstart", (e) => e.preventDefault());
    root.addEventListener("drop", (e) => e.preventDefault());
    d.addEventListener("selectionchange", refreshTools);
    d.addEventListener("keyup", refreshTools);
    setReady(true);
  }, [lockToast, markDirty, refreshTools]);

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
      // Nothing selected yet: put the caret at the end of the article.
      const r = d.createRange();
      r.selectNodeContents(root);
      r.collapse(false);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    return d;
  };

  /** The block element around the caret, inside the editable root. */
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

  const run = (cmd: string, value?: string) => {
    const d = focusEditor();
    if (!d) return;
    try {
      d.execCommand(cmd, false, value);
    } catch {
      /* unsupported command: ignore */
    }
    markDirty();
    refreshTools();
  };

  const setBlock = (tag: "h2" | "h3") => {
    const d = focusEditor();
    if (!d) return;
    const next = tools.block === tag ? "p" : tag;
    d.execCommand("formatBlock", false, `<${next}>`);
    restyle(caretBlock(d, next));
    markDirty();
    refreshTools();
  };

  const toggleList = (kind: "ul" | "ol") => {
    const d = focusEditor();
    if (!d) return;
    d.execCommand(kind === "ul" ? "insertUnorderedList" : "insertOrderedList");
    restyle(caretBlock(d, kind));
    markDirty();
    refreshTools();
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
    markDirty();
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
    markDirty();
    refreshTools();
  };

  const save = async () => {
    const root = rootRef.current;
    if (!root || saving) return;
    const { html, restored } = mergeEdited(root.innerHTML, split.parts);
    const ok = await onSave(html, restored);
    if (ok) setDirty(false);
  };

  const cancel = () => {
    if (
      dirty &&
      !window.confirm("Да отменя ли ръчните промени? Незапазеното ще се изгуби.")
    ) {
      return;
    }
    setDirty(false);
    onCancel();
  };

  const toolsOff = !ready || saving;

  return (
    <section
      aria-label="Ръчна редакция"
      className="flex min-h-0 flex-1 flex-col gap-2"
    >
      <div className="sticky top-0 z-10 -mx-1 space-y-2 bg-ink-2/95 px-1 pb-1 pt-0.5 backdrop-blur-sm lg:static lg:bg-transparent lg:backdrop-blur-none">
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-brass/35 bg-surface p-1.5 shadow-[0_1px_2px_rgba(40,30,20,0.04)]">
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
            <Tool label="Заглавие (H2)" pressed={tools.block === "h2"} disabled={toolsOff} onClick={() => setBlock("h2")}>
              <Icons.heading2 />
            </Tool>
            <Tool label="Подзаглавие (H3)" pressed={tools.block === "h3"} disabled={toolsOff} onClick={() => setBlock("h3")}>
              <Icons.heading3 />
            </Tool>
            <Sep />
            <Tool label="Списък с точки" pressed={tools.ul} disabled={toolsOff} onClick={() => toggleList("ul")}>
              <Icons.list />
            </Tool>
            <Tool label="Номериран списък" pressed={tools.ol} disabled={toolsOff} onClick={() => toggleList("ol")}>
              <Icons.listOrdered />
            </Tool>
            <Sep />
            <Tool label="Линк" pressed={tools.link || linkOpen} disabled={toolsOff} onClick={openLink}>
              <Icons.link />
            </Tool>
            <Tool label="Отмени последното" disabled={toolsOff} onClick={() => run("undo")}>
              <Icons.undo />
            </Tool>
          </div>
          <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
            <Button
              variant="ghost"
              size="sm"
              onClick={cancel}
              disabled={saving}
              className="flex-1 sm:flex-none"
            >
              Откажи
            </Button>
            <Button
              size="sm"
              onClick={save}
              disabled={!ready || !dirty || saving}
              className="flex-1 sm:flex-none"
            >
              {saving ? <Icons.loader className="animate-spin" /> : <Icons.check />}
              Запази
            </Button>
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
          Пиши направо в статията. Снимката, продуктите и другите блокове с пунктир не се
          променят. {dirty ? "Има незапазени промени." : ""}
        </p>
      </div>

      <iframe
        ref={frameRef}
        srcDoc={srcDoc}
        // Same-origin so the dashboard can drive the editor; still no scripts,
        // forms, popups or navigation inside the article.
        sandbox="allow-same-origin"
        onLoad={onFrameLoad}
        title={`Ръчна редакция: ${title}`}
        className="h-[65dvh] w-full shrink-0 rounded-lg border border-brass/40 bg-white lg:h-auto lg:min-h-[420px] lg:flex-1"
      />
    </section>
  );
}
