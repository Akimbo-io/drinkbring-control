"use client";

/**
 * One generated article. The collapsed card (row / featured / grid) opens a
 * master-detail EDIT MODAL: a left config rail (Бриф + SEO side by side, a
 * container-query 2-up grid so both stay visible without scrolling) and a right
 * live preview, with a persistent action bar across the bottom.
 *
 *  - „Регенерирай" (primary) re-writes the article AND the cover image from the
 *    edited brief. Locked until the brief is actually changed, so a typo fix
 *    never burns a full re-generation.
 *  - „Запази" (secondary) persists the SEO fields instantly — no regeneration.
 *  - „Пренапиши с AI" (under the preview) takes free-text instructions and
 *    rewrites the article IN PLACE (keeping the cover + product cards) — the
 *    plain-language replacement for the old raw-HTML editor.
 *  - „Редактирай ръчно" (above the preview) turns the preview into a WYSIWYG
 *    editor for small hand fixes (a word, a sentence, a paragraph) with a tiny
 *    toolbar. Still no raw HTML: cover, product cards and other non-text blocks
 *    are locked and put back verbatim on save (components/blog/manual-editor.tsx,
 *    lib/blog-manual-edit.ts). Saves through the same PATCH + sanitiser.
 *  - The bottom action bar keeps the image step, the publish gate (confirmed +
 *    master env switch), delete and copy-HTML — always reachable.
 *
 * The publish mode (live vs test) is read server-side in the blog page and
 * passed down as `publishLive` — visible BEFORE the click, never as an env name.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { runBlogImages, BlogImageError } from "@/lib/blog-image-client";
import * as Dialog from "@radix-ui/react-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { ModeBanner } from "@/components/ui/mode-badge";
import { ManualArticleEditor, type ArticleEditorHandle } from "@/components/blog/manual-editor";
import {
  GooglePreview,
  ProductPicker,
  SaveStatus,
  TagChips,
  type PickedProduct,
  type SaveState,
} from "@/components/blog/editor-parts";
import {
  CLUSTERS,
  POST_TYPES,
  TYPE_GROUPS,
  type PostType,
} from "@/lib/blog-standard";
import type { BlogPostRow } from "@/lib/blog";

/** What the server says about pushing an edit into the shop (published posts). */
type SyncInfo = { ok: boolean; synced?: boolean; reason?: string; error?: string };

/** One sentence for the operator: did the edit reach the shop? */
function syncNote(sync: SyncInfo | null | undefined, base: string): string {
  if (!sync) return base;
  if (sync.ok && sync.synced) return `${base} Обновена и в магазина.`;
  if (sync.ok) return `${base} Магазинът не е обновен (${sync.reason ?? "тренировъчен режим"}).`;
  return `${base} Магазинът не се обнови: ${sync.error ?? "грешка"}.`;
}

const STATUS_META: Record<BlogPostRow["status"], { label: string; tone: "neutral" | "warning" | "success" }> = {
  draft: { label: "чернова", tone: "neutral" },
  in_review: { label: "за преглед", tone: "warning" },
  published: { label: "публикувана", tone: "success" },
};

const TYPE_OPTIONS = Object.entries(POST_TYPES).map(([value, t]) => ({
  value: value as PostType,
  label: t.label,
}));

function postTypeLabel(type: string): string {
  return POST_TYPES[type as PostType]?.label ?? type;
}

/**
 * Bulgarian-only errors (same idiom as post-card): already-Bulgarian server
 * messages pass through, known config errors get a friendly explanation,
 * raw English dev strings and network failures fall back to `fallback`.
 */
function humanizeError(raw: string | null | undefined, fallback: string): string {
  const msg = (raw ?? "").trim();
  if (/[А-Яа-я]/.test(msg)) return msg;
  if (msg.includes("SUPABASE_SERVICE_ROLE_KEY")) {
    return "Системата още не е настроена докрай. Свържи се с човека, който поддържа таблото.";
  }
  return fallback;
}

// Shared input idiom (same as the composer modal fields). On the white config
// cards, a strong hairline keeps the field visible against the card surface.
const INPUT_CLS =
  "w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-[13px] text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/30";

const LABEL_CLS = "text-[11px] uppercase tracking-wider text-cream-faint block mb-1.5";

// The generator leaves "[ДАННИ: <hint>]" where it refused to invent a number;
// the worker fills each one from a dedicated mini-form (no HTML digging).
const DANNI_RE = /\[ДАННИ:([^\]]*)\]/g;

// One-tap starters for the „Пренапиши с AI" box — append to whatever the
// operator has already typed, so they compose instructions instead of retyping.
const REWRITE_HINTS = [
  "По-кратко",
  "По-подробно",
  "По-топъл тон",
  "По-просто и разговорно",
  "Повече за сервирането",
  "Добави сравнителна таблица",
] as const;

/**
 * Collapsed-header presentation:
 *  - "row"      — the original compact list row (default, used elsewhere).
 *  - "featured" — the big editorial cover (lead article on /blog).
 *  - "grid"     — a 2-up editorial card (remaining articles on /blog).
 * Every variant opens the SAME edit modal, so all working flows (editor,
 * [ДАННИ:] forms, preview, regenerate, publish gate) are shared.
 */
export type ArticleCardVariant = "row" | "featured" | "grid";

/** A striped "заглавно изображение" placeholder shown when a post has no cover
 *  image yet. Decorative only — the diagonal stripes are pure CSS. Borders and
 *  rounding are supplied by the call site so it can sit flush in a card. */
function CoverPlaceholder({ className }: { className?: string }) {
  return (
    <div
      className={`flex items-center justify-center overflow-hidden bg-[repeating-linear-gradient(135deg,var(--color-surface-2)_0,var(--color-surface-2)_10px,transparent_10px,transparent_20px)] ${className ?? ""}`}
      aria-hidden
    >
      <span className="text-[10px] uppercase tracking-wider text-cream-faint">
        заглавно изображение
      </span>
    </div>
  );
}

/** The cover panel for the editorial cards: the real generated cover when the
 *  post has one, otherwise the striped placeholder. Sizing/borders/rounding all
 *  ride in via `className` so the same panel fits the featured hero and the grid
 *  cards. Decorative (the title beside it carries the meaning), hence aria-hidden. */
function CoverVisual({ post, className }: { post: BlogPostRow; className?: string }) {
  if (post.cover_image_url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- CloudCart/remote covers, not a static asset
      <img
        src={post.cover_image_url}
        alt=""
        aria-hidden
        className={`object-cover ${className ?? ""}`}
      />
    );
  }
  return <CoverPlaceholder className={className} />;
}

/** The shared meta line: word count · type · cluster · keyword · date. */
function ArticleMeta({ post }: { post: BlogPostRow }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-[11px] text-cream-faint">
      <span className="mono-num tabular-nums">{post.word_count} думи</span>
      <span>·</span>
      <span>{postTypeLabel(post.post_type)}</span>
      {post.cluster ? (
        <>
          <span>·</span>
          <span>клъстър {post.cluster}</span>
        </>
      ) : null}
      <span>·</span>
      <span>„{post.keyword}“</span>
      <span>·</span>
      <span className="tabular-nums">
        {new Date(post.created_at).toLocaleDateString("bg-BG", {
          day: "numeric",
          month: "short",
        })}
      </span>
    </div>
  );
}

type MetaSnap = { metaTitle: string; metaDescription: string; category: string; tags: string };

function metaSnapshot(p: {
  meta_title: string | null;
  meta_description: string | null;
  category: string | null;
  tags: string[] | null;
}): MetaSnap {
  return {
    metaTitle: p.meta_title ?? "",
    metaDescription: p.meta_description ?? "",
    category: p.category ?? "",
    tags: (p.tags ?? []).join(", "),
  };
}

/** Is version stamp `a` later than `b`? (Unparseable stamps: any change counts.) */
function isNewer(a: string, b: string): boolean {
  const x = Date.parse(a);
  const y = Date.parse(b);
  return Number.isNaN(x) || Number.isNaN(y) ? a !== b : x > y;
}

const parseTags = (s: string) =>
  s
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

type SavedRow = {
  body_html: string;
  meta_title: string | null;
  meta_description: string | null;
  category: string | null;
  tags: string[] | null;
  updated_at: string;
};

/** Product photos already in the article (its product cards), for the cover picker. */
function articleProductPhotos(body: string): PickedProduct[] {
  const out: PickedProduct[] = [];
  const seen = new Set<string>();
  for (const m of body.matchAll(/<img src="([^"]+)" alt="([^"]*)" style="width:132px/g)) {
    const image = m[1].replace(/&amp;/g, "&");
    if (seen.has(image)) continue;
    seen.add(image);
    const name = m[2].replace(/&amp;/g, "&").replace(/&quot;/g, '"');
    out.push({ url: image, image, name });
  }
  return out;
}

const SECTION_CLS = "text-[11px] font-semibold uppercase tracking-[0.16em] text-brass";

export function ArticleCard({
  post,
  publishLive,
  variant = "row",
}: {
  post: BlogPostRow;
  publishLive: boolean;
  variant?: ArticleCardVariant;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [warningsReviewed, setWarningsReviewed] = React.useState(false);

  // SEO fields (pre-filled from the stored row; saved together with the text).
  const [metaTitle, setMetaTitle] = React.useState(post.meta_title ?? "");
  const [metaDescription, setMetaDescription] = React.useState(post.meta_description ?? "");
  const [category, setCategory] = React.useState(post.category ?? "");
  const [tagsText, setTagsText] = React.useState((post.tags ?? []).join(", "));

  // Free-text „Пренапиши цялата статия" instructions. Cleared once a revision lands.
  const [rewrite, setRewrite] = React.useState("");

  // Brief drafts — the regeneration inputs. `topic` and `typesFilter` live only
  // in the stored brief; everything else also has a top-level column fallback.
  const baseTopic = post.brief?.topic ?? post.title;
  const baseKeyword = post.brief?.keyword ?? post.keyword;
  const baseType = (post.brief?.type ?? post.post_type) as PostType;
  const baseCluster = post.brief?.cluster ?? post.cluster ?? "";
  const baseTypes = React.useMemo(() => post.brief?.typesFilter ?? [], [post.brief]);
  const [topic, setTopic] = React.useState(baseTopic);
  const [keyword, setKeyword] = React.useState(baseKeyword);
  const [briefType, setBriefType] = React.useState<PostType>(baseType);
  const [cluster, setCluster] = React.useState(baseCluster);
  const [typesFilter, setTypesFilter] = React.useState<string[]>(baseTypes);

  // ── The article editor + one autosave for text and SEO fields ─────────────
  // Drafts save by themselves ~1.5 s after the last change. Published articles
  // keep an explicit „Запази" (their stored text goes live on „Обнови на сайта").
  // Every save carries the version the window last saw, so two tabs on one
  // login can't silently overwrite each other (the server answers 409).
  const isPublished = post.status === "published";
  const editable = !isPublished;
  const autosave = editable;
  const editorRef = React.useRef<ArticleEditorHandle>(null);
  const [editorKey, setEditorKey] = React.useState(0);
  // What the editor loads when it (re)mounts: the stored body, or a version we
  // just saved ourselves (restore, a filled placeholder) before props catch up.
  const [editorBody, setEditorBody] = React.useState(post.body_html);
  const [saveState, setSaveState] = React.useState<SaveState>({ kind: "idle" });
  const saveStateRef = React.useRef(saveState);
  saveStateRef.current = saveState;
  const lastSentBody = React.useRef(post.body_html);
  const lastMeta = React.useRef<MetaSnap>(metaSnapshot(post));
  const updatedAt = React.useRef(post.updated_at);
  // Every body this window stored itself. Its echo from the server (router
  // refresh) must never reload the editor, even an OLDER one arriving after a
  // newer save: that would put back older text and an older version stamp.
  const ownBodies = React.useRef<Set<string>>(new Set());
  const savingNow = React.useRef(false);
  const saveAgain = React.useRef(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const opened = React.useRef<{ body: string; meta: MetaSnap } | null>(null);
  const pendingReload = React.useRef(false);
  const [savedSinceOpen, setSavedSinceOpen] = React.useState(false);
  const [picker, setPicker] = React.useState<
    null | { mode: "cover" } | { mode: "product"; index: number; bestFor: string; rank: number }
  >(null);
  const [pickerBusy, setPickerBusy] = React.useState(false);

  /** Put the server's version into the window (another tab, a regenerate, a
   *  new cover, a restore): fields, version, and a fresh editor. */
  const loadFromServer = (p: SavedRow) => {
    lastSentBody.current = p.body_html;
    lastMeta.current = metaSnapshot(p);
    updatedAt.current = p.updated_at;
    ownBodies.current = new Set();
    setMetaTitle(p.meta_title ?? "");
    setMetaDescription(p.meta_description ?? "");
    setCategory(p.category ?? "");
    setTagsText((p.tags ?? []).join(", "));
    setEditorBody(p.body_html);
    setEditorKey((k) => k + 1);
    setSaveState({ kind: "idle" });
  };

  // The server re-renders the row outside this window (regenerate, image step,
  // another tab). React's "adjust state during render" pattern; our own
  // autosave coming back is recognised and does NOT reload the editor.
  const [seenBody, setSeenBody] = React.useState(post.body_html);
  const [seenUpdated, setSeenUpdated] = React.useState(post.updated_at);
  if (post.body_html !== seenBody || (pendingReload.current && post.updated_at !== seenUpdated)) {
    setSeenBody(post.body_html);
    setSeenUpdated(post.updated_at);
    if (!pendingReload.current && ownBodies.current.has(post.body_html)) {
      // Our own save coming back (maybe a late, older one): keep the editor as it is.
    } else {
      pendingReload.current = false;
      loadFromServer(post);
      setTopic(post.brief?.topic ?? post.title);
      setKeyword(post.brief?.keyword ?? post.keyword);
      setBriefType((post.brief?.type ?? post.post_type) as PostType);
      setCluster(post.brief?.cluster ?? post.cluster ?? "");
      setTypesFilter(post.brief?.typesFilter ?? []);
    }
  } else if (post.updated_at !== seenUpdated) {
    setSeenUpdated(post.updated_at);
    const k = saveStateRef.current.kind;
    // Only ever move the version stamp forward: a late echo of an older save
    // would otherwise make the next save fail as a conflict.
    if (k !== "dirty" && k !== "saving" && isNewer(post.updated_at, updatedAt.current)) {
      updatedAt.current = post.updated_at;
    }
  }

  const fieldsRef = React.useRef({ metaTitle, metaDescription, category, tagsText });
  fieldsRef.current = { metaTitle, metaDescription, category, tagsText };

  /** Save whatever changed (text and/or SEO fields) right now. */
  const saveNow = async (): Promise<boolean> => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (saveStateRef.current.kind === "conflict") return false;
    if (savingNow.current) {
      saveAgain.current = true;
      return false;
    }
    const f = fieldsRef.current;
    const l = lastMeta.current;
    const html = editorRef.current?.getHtml() ?? null;
    const patch: Record<string, unknown> = {};
    const sent: MetaSnap = { ...l };
    if (f.metaTitle !== l.metaTitle) {
      patch.meta_title = f.metaTitle.trim() || null;
      sent.metaTitle = f.metaTitle;
    }
    if (f.metaDescription !== l.metaDescription) {
      patch.meta_description = f.metaDescription.trim() || null;
      sent.metaDescription = f.metaDescription;
    }
    if (f.category !== l.category) {
      patch.category = f.category.trim() || null;
      sent.category = f.category;
    }
    if (parseTags(f.tagsText).join("|") !== parseTags(l.tags).join("|")) {
      patch.tags = parseTags(f.tagsText);
      sent.tags = f.tagsText;
    }
    if (html !== null && html !== lastSentBody.current) patch.body_html = html;
    if (Object.keys(patch).length === 0) {
      setSaveState((s) => (s.kind === "dirty" || s.kind === "error" ? { kind: "idle" } : s));
      return true;
    }
    savingNow.current = true;
    setSaveState({ kind: "saving" });
    try {
      const res = await fetch(`/api/blog/${post.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...patch, expected_updated_at: updatedAt.current }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        conflict?: boolean;
        post?: SavedRow;
      };
      if (res.status === 409 && data.conflict) {
        setSaveState({
          kind: "conflict",
          message: data.error ?? "Статията е променена другаде. Презареди я.",
        });
        return false;
      }
      if (!res.ok || !data.ok || !data.post) {
        throw new Error(data.error ?? "Запазването не мина. Опитай пак след малко.");
      }
      if (patch.body_html !== undefined) {
        lastSentBody.current = patch.body_html as string;
        ownBodies.current.add(data.post.body_html);
      }
      lastMeta.current = sent;
      updatedAt.current = data.post.updated_at;
      setSavedSinceOpen(true);
      setSaveState({ kind: "saved", at: new Date() });
      router.refresh();
      return true;
    } catch (e) {
      setSaveState({
        kind: "error",
        message: humanizeError((e as Error).message, "Запазването не мина. Опитай пак след малко."),
      });
      return false;
    } finally {
      savingNow.current = false;
      if (saveAgain.current) {
        saveAgain.current = false;
        void saveNowRef.current();
      }
    }
  };
  const saveNowRef = React.useRef(saveNow);
  saveNowRef.current = saveNow;

  /** Something changed: drafts save shortly after the last keystroke. */
  const scheduleSave = React.useCallback(() => {
    if (saveStateRef.current.kind === "conflict") return;
    setSaveState({ kind: "dirty" });
    if (!autosave) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void saveNowRef.current(), 1500);
  }, [autosave]);

  /** Wait for a running save, then save what's left. True = all stored. */
  const flush = async (): Promise<boolean> => {
    while (savingNow.current) await new Promise((r) => setTimeout(r, 150));
    return saveNowRef.current();
  };

  // SEO fields join the same autosave.
  React.useEffect(() => {
    const l = lastMeta.current;
    if (
      metaTitle !== l.metaTitle ||
      metaDescription !== l.metaDescription ||
      category !== l.category ||
      parseTags(tagsText).join("|") !== parseTags(l.tags).join("|")
    ) {
      scheduleSave();
    }
  }, [metaTitle, metaDescription, category, tagsText, scheduleSave]);

  // Closing the tab / reloading with something unsaved asks first.
  React.useEffect(() => {
    if (!open) return;
    const warn = (e: BeforeUnloadEvent) => {
      const k = saveStateRef.current.kind;
      if (k === "dirty" || k === "saving" || k === "error" || k === "conflict") {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [open]);

  React.useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const metaTitleId = React.useId();
  const metaDescId = React.useId();
  const categoryId = React.useId();
  const tagsId = React.useId();
  const topicId = React.useId();
  const keywordId = React.useId();
  const clusterId = React.useId();
  const typeLabelId = React.useId();
  const groupsLabelId = React.useId();

const status = STATUS_META[post.status];
  const warnings = post.warnings ?? [];
  const [confirmMode, setConfirmMode] = React.useState<"publish" | "update">("publish");
  // Published posts are editable since 2026-09: SEO fields, „Пренапиши с AI"
  // Unfilled "[ДАННИ: …]" or "(Данни: …)" placeholder = the draft is incomplete;
  // publishing is blocked entirely until it is filled in via the forms below.
  const hasUnfilledPlaceholder = /[\[(]\s*данни\s*:/iu.test(post.body_html);

  // Unique unfilled tokens in the stored article → one mini-form each.
  const danniTokens = React.useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{ token: string; hint: string }> = [];
    for (const m of post.body_html.matchAll(DANNI_RE)) {
      if (seen.has(m[0])) continue;
      seen.add(m[0]);
      out.push({ token: m[0], hint: m[1].trim() });
    }
    return out;
  }, [post.body_html]);

  const coverPhotos = React.useMemo(() => articleProductPhotos(post.body_html), [post.body_html]);

  // The brief unlocks „Регенерирай"; unsaved changes block „Обнови на сайта".
  const briefDirty =
    topic.trim() !== (baseTopic ?? "").trim() ||
    keyword.trim() !== (baseKeyword ?? "").trim() ||
    briefType !== baseType ||
    (cluster || "") !== (baseCluster || "") ||
    [...typesFilter].sort().join("|") !== [...baseTypes].sort().join("|");
  const unsaved = ["dirty", "saving", "error", "conflict"].includes(saveState.kind);

  const call = async (
    label: string,
    input: { url: string; method?: string; body?: unknown },
  ): Promise<Record<string, unknown> | null> => {
    if (busy) return null;
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(input.url, {
        method: input.method ?? "POST",
        headers: { "content-type": "application/json" },
        body: input.body !== undefined ? JSON.stringify(input.body) : undefined,
      });
      const data = (await res.json()) as Record<string, unknown>;
      if (!res.ok)
        throw new Error(
          (data.error as string) ?? "Заявката не мина. Опитай пак след малко.",
        );
      return data;
    } catch (e) {
      setError(
        humanizeError(
          (e as Error).message,
          "Заявката не мина. Опитай пак след малко.",
        ),
      );
      return null;
    } finally {
      setBusy(null);
    }
  };

  /** Open the window: the current stored version is the „open" snapshot. */
  const openEditor = () => {
    opened.current = { body: post.body_html, meta: metaSnapshot(post) };
    lastSentBody.current = post.body_html;
    lastMeta.current = metaSnapshot(post);
    updatedAt.current = post.updated_at;
    ownBodies.current = new Set();
    setMetaTitle(post.meta_title ?? "");
    setMetaDescription(post.meta_description ?? "");
    setCategory(post.category ?? "");
    setTagsText((post.tags ?? []).join(", "));
    setSavedSinceOpen(false);
    setSaveState({ kind: "idle" });
    setNotice(null);
    setError(null);
    setEditorBody(post.body_html);
    setEditorKey((k) => k + 1);
    setOpen(true);
  };

  /** Close: drafts store what's left first; unsaved published edits ask. */
  const closeEditor = async () => {
    const k = saveStateRef.current.kind;
    if (k === "conflict") {
      if (!window.confirm("Последните промени не са запазени, защото статията е променена другаде. Да затворя ли?")) return;
    } else if (k === "dirty" || k === "saving" || k === "error") {
      if (autosave) {
        const ok = await flush();
        if (!ok && !window.confirm("Последните промени не се запазиха. Да затворя ли все пак?")) return;
      } else if (!window.confirm("Има незапазени промени. Да затворя ли без запазване?")) {
        return;
      }
    }
    setOpen(false);
  };

  /** After a 409: load the newest stored version (local unsaved edits are dropped). */
  const reloadLatest = () => {
    pendingReload.current = true;
    loadFromServer(post);
    router.refresh();
  };

  /** „Върни както беше при отварянето" — put back the version from when the window opened. */
  const restoreOpened = async () => {
    const snap = opened.current;
    if (!snap) return;
    if (!window.confirm("Да върна ли статията както беше, когато отвори прозореца? Промените след това ще се изгубят.")) return;
    if (timer.current) clearTimeout(timer.current);
    while (savingNow.current) await new Promise((r) => setTimeout(r, 150));
    const data = await call("restore", {
      url: `/api/blog/${post.id}`,
      method: "PATCH",
      body: {
        body_html: snap.body,
        meta_title: snap.meta.metaTitle.trim() || null,
        meta_description: snap.meta.metaDescription.trim() || null,
        category: snap.meta.category.trim() || null,
        tags: parseTags(snap.meta.tags),
      },
    });
    const saved = data?.post as SavedRow | undefined;
    if (data?.ok && saved) {
      loadFromServer(saved);
      ownBodies.current.add(saved.body_html);
      setSavedSinceOpen(false);
      setNotice("Върнато както беше при отварянето.");
      router.refresh();
    }
  };

/** Shared tail of every editor save: sync the draft to the SANITISED body
   *  the server actually stored, confirm, refresh the server props. */
  const afterSave = (data: Record<string, unknown>, fallbackBody: string) => {
    const saved = data.post as { body_html?: unknown } | undefined;
    setEditorBody(typeof saved?.body_html === "string" ? saved.body_html : fallbackBody);
    setNotice(syncNote(data.sync as SyncInfo | null | undefined, "Запазено."));
    router.refresh();
  };

  // Submit, then poll every 5s until both images are stored (lib/blog-image-client),
  // so a slow kie.ai queue never times out one long request.
  const generateHero = async () => {
    if (busy) return;
    if (!(await flush())) {
      setError("Първо трябва да се запазят промените (виж съобщението горе).");
      return;
    }
    setBusy("hero");
    setError(null);
    setNotice("Генерира се нова корица с AI (1–10 мин)…");
    try {
      await runBlogImages(post.id);
      setNotice(null);
      router.refresh();
    } catch (e) {
      setNotice(null);
      setError(humanizeError((e as Error).message, "Изображението не се получи. Опитай пак след малко."));
    } finally {
      setBusy(null);
    }
  };

  /** „Смени корицата" → a catalog product photo (no AI, no charge). */
  const pickCover = async (p: PickedProduct) => {
    setPickerBusy(true);
    try {
      if (!(await flush())) throw new Error("Първо трябва да се запазят промените.");
      const res = await fetch(`/api/blog/${post.id}/cover`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ imageUrl: p.image }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error ?? "Корицата не се смени.");
      setPicker(null);
      toast.success("Корицата е сменена.");
      router.refresh();
    } catch (e) {
      toast.error(humanizeError((e as Error).message, "Корицата не се смени. Опитай пак."));
    } finally {
      setPickerBusy(false);
    }
  };

  /** „Смени продукта" → the card is rendered server-side from our catalog. */
  const pickProduct = async (p: PickedProduct) => {
    if (picker?.mode !== "product") return;
    setPickerBusy(true);
    try {
      const res = await fetch("/api/blog/product-card", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ productUrl: p.url, bestFor: picker.bestFor, rank: picker.rank }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; html?: string; name?: string };
      if (!res.ok || !data.ok || !data.html) throw new Error(data.error ?? "Продуктът не се смени.");
      editorRef.current?.replaceBlock(picker.index, data.html);
      setPicker(null);
      toast.success(`Продуктът е сменен: ${data.name ?? p.name}.`);
    } catch (e) {
      toast.error(humanizeError((e as Error).message, "Продуктът не се смени. Опитай пак."));
    } finally {
      setPickerBusy(false);
    }
  };

  /** One-line note about what the Bulgarian proofread changed before sending. */
  const proofreadNote = (data: Record<string, unknown>): string => {
    const n = Array.isArray(data.proofread_fixes) ? data.proofread_fixes.length : 0;
    return n > 0 ? ` Правописната проверка поправи ${n} ${n === 1 ? "място" : "места"}.` : "";
  };

  /** Replace ONE exact [ДАННИ: …] token (every occurrence) in the article as it
   *  is in the editor now, and store it. */
  const fillToken = async (token: string, value: string) => {
    const v = value.trim();
    if (!v) return;
    if (!(await flush())) {
      setError("Първо трябва да се запазят промените (виж съобщението горе).");
      return;
    }
    const html = editorRef.current?.getHtml() ?? post.body_html;
    const nextBody = html.split(token).join(v);
    const data = await call("save", {
      url: `/api/blog/${post.id}`,
      method: "PATCH",
      body: { body_html: nextBody, expected_updated_at: updatedAt.current },
    });
    const saved = data?.post as SavedRow | undefined;
    if (data?.ok && saved) {
      loadFromServer(saved);
      ownBodies.current.add(saved.body_html);
      setNotice("Попълнено и запазено.");
      router.refresh();
    }
  };

  const toggleType = (g: string) =>
    setTypesFilter((cur) => (cur.includes(g) ? cur.filter((x) => x !== g) : [...cur, g]));

  /** „Регенерирай" — rewrite the article from the edited brief, then repaint the
   *  cover/hero. Two requests (each AI step runs for minutes); progress rides a
   *  non-blocking sonner toast so the window stays usable. */
  const regenerate = async () => {
    if (busy || !briefDirty) return;
    if (!window.confirm("Регенерирането пише статията наново по брифа и заменя целия текст (и ръчните ти промени). Продължавам ли?")) return;
    if (!(await flush())) {
      setError("Първо трябва да се запазят промените (виж съобщението горе).");
      return;
    }
    setBusy("regenerate");
    setError(null);
    setNotice(null);
    const tid = toast.loading("Пренаписвам статията по новия бриф… (1–3 мин)");
    try {
      const res = await fetch(`/api/blog/${post.id}/regenerate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          topic: topic.trim(),
          keyword: keyword.trim(),
          type: briefType,
          types_filter: typesFilter.length ? typesFilter : undefined,
          cluster: cluster || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? "Регенерирането не мина. Опитай пак след малко.");
      }
      router.refresh();
      toast.loading("Правя ново заглавно изображение… (1–10 мин)", { id: tid });

      let imgErr: BlogImageError | null = null;
      try {
        await runBlogImages(post.id);
      } catch (e) {
        imgErr = e instanceof BlogImageError ? e : new BlogImageError((e as Error).message);
      }
      router.refresh();
      if (imgErr?.status === 402) {
        toast.error(
          humanizeError(imgErr.message, "Статията е пренаписана, но няма кредити за изображението."),
          { id: tid },
        );
      } else if (imgErr) {
        const why = humanizeError(imgErr.message, "");
        toast.warning(
          `Статията е пренаписана, но изображението не се получи${why ? `: ${why}` : "."} Пробвай „Нова с AI“ при корицата.`,
          { id: tid, duration: 20_000 },
        );
      } else {
        toast.success("Готово — статията и изображението са обновени.", { id: tid });
      }
    } catch (e) {
      toast.error(
        humanizeError((e as Error).message, "Регенерирането не мина. Опитай пак след малко."),
        { id: tid },
      );
    } finally {
      setBusy(null);
    }
  };

  /** „Пренапиши цялата статия" — the model rewrites the article from its own
   *  last version (the generator doc), so hand edits are NOT carried over: the
   *  person is told so before it runs. */
  const revise = async () => {
    const instructions = rewrite.trim();
    if (busy || !instructions) return;
    if (autosave) {
      if (!(await flush())) {
        setError("Първо трябва да се запазят промените (виж съобщението горе).");
        return;
      }
    } else if (
      // A published article never saves by itself (its text goes live on
      // „Обнови на сайта“), so unsaved hand edits are not stored first.
      unsaved &&
      !window.confirm("Имаш незапазени ръчни промени. Пренаписването ще ги замени. Продължавам ли?")
    ) {
      return;
    }
    setBusy("revise");
    setError(null);
    setNotice(null);
    const tid = toast.loading("Пренаписвам статията по указанията… (1–3 мин)");
    try {
      const res = await fetch(`/api/blog/${post.id}/revise`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ instructions }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        sync?: SyncInfo | null;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? "Пренаписването не мина. Опитай пак след малко.");
      }
      setRewrite("");
      router.refresh();
      toast.success(syncNote(data.sync, "Готово, статията е пренаписана по указанията."), { id: tid });
    } catch (e) {
      toast.error(
        humanizeError((e as Error).message, "Пренаписването не мина. Опитай пак след малко."),
        { id: tid },
      );
    } finally {
      setBusy(null);
    }
  };

/** „Провери правописа" — proofread + dash rule over the stored article, in
   *  place. Same toast pattern as revise; the server syncs a published post. */
  const proofread = async () => {
    if (busy) return;
    setBusy("proofread");
    setError(null);
    setNotice(null);
    const tid = toast.loading("Проверявам правописа… (около минута)");
    try {
      const res = await fetch(`/api/blog/${post.id}/proofread`, { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        changed?: number;
        sync?: SyncInfo | null;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? "Проверката не мина. Опитай пак след малко.");
      }
      router.refresh();
      toast.success(syncNote(data.sync, `Готово, поправени ${data.changed ?? 0} места.`), { id: tid });
    } catch (e) {
      toast.error(
        humanizeError((e as Error).message, "Проверката не мина. Опитай пак след малко."),
        { id: tid },
      );
    } finally {
      setBusy(null);
    }
  };

  /** Append a one-tap starter to the rewrite box (comma-joined), then focus it. */
  const addRewriteHint = (hint: string) =>
    setRewrite((cur) => {
      const t = cur.trim();
      if (!t) return hint;
      if (t.toLowerCase().includes(hint.toLowerCase())) return cur;
      return `${t.replace(/[.,\s]+$/, "")}, ${hint.toLowerCase()}`;
    });

  const openPublishDialog = async () => {
    if (!(await flush())) {
      setError("Първо трябва да се запазят промените (виж съобщението горе).");
      return;
    }
    setConfirmMode("publish");
    setWarningsReviewed(false);
    setConfirmOpen(true);
  };

  const openUpdateDialog = () => {
    setConfirmMode("update");
    setWarningsReviewed(false);
    setConfirmOpen(true);
  };

  const publish = async () => {
    setConfirmOpen(false);
    const data = await call("publish", {
      url: `/api/blog/${post.id}/publish`,
      body: { confirmed: true },
    });
    if (!data) return;
    if (data.dry_run) {
      setNotice(
        "Тестов режим: публикуването към магазина е изключено. Проверката мина успешно, нищо не е изпратено.",
      );
    } else if (data.ok) {
      setNotice(
        `✓ Статия №${String(data.cloudcart_post_id)} в блога на магазина.${proofreadNote(data)}`,
      );
      router.refresh();
    }
  };

  /** „Обнови на сайта“ — push the stored (edited) version of a live article. */
  const updateLive = async () => {
    setConfirmOpen(false);
    const data = await call("update", {
      url: `/api/blog/${post.id}/update`,
      body: { confirmed: true },
    });
    if (!data) return;
    if (data.dry_run) {
      setNotice(
        "Тестов режим: обновяването на сайта е изключено. Проверката мина успешно, нищо не е изпратено.",
      );
    } else if (data.ok) {
      setNotice(`✓ Статията на сайта е обновена.${proofreadNote(data)}`);
      router.refresh();
    }
  };

  const discard = async () => {
    if (!window.confirm(`Изтриване на черновата „${post.title}“?`)) return;
    if (timer.current) clearTimeout(timer.current);
    const data = await call("delete", { url: `/api/blog/${post.id}`, method: "DELETE" });
    if (data?.ok) {
      setSaveState({ kind: "idle" });
      setOpen(false);
      router.refresh();
    }
  };

  const copyHtml = async () => {
    try {
      await navigator.clipboard.writeText(editorRef.current?.getHtml() ?? post.body_html);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Копирането се провали — селектирай ръчно от статията.");
    }
  };

  // The badge cluster shared by every variant's collapsed header. „визуал" =
  // the post already has a cover image (gold tag with an image glyph, on-theme).
  const headerBadges = (
    <>
      <Badge tone={status.tone}>{status.label}</Badge>
      {warnings.length > 0 && post.status !== "published" ? (
        <Badge tone="warning">{warnings.length} предупр.</Badge>
      ) : null}
      {post.cover_image_url ? (
        <Badge tone="warning">
          <Icons.image className="size-3" aria-hidden />
          визуал
        </Badge>
      ) : null}
    </>
  );

  return (
    <div className="rounded-md border border-line bg-surface-2/40">
      {variant === "featured" ? (
        /* Editorial lead "cover": a full-height image panel on the LEFT, then
           the eyebrow, big serif title, badges, lead paragraph, meta line and
           the two CTAs on the RIGHT. "Прегледай и редактирай" opens the edit
           modal; "Заглавно изображение" runs the image-gen. */
        <div className="flex flex-col sm:flex-row">
          <div className="sm:w-[34%] sm:shrink-0">
            <CoverVisual
              post={post}
              className="h-44 w-full rounded-t-md border-b border-line sm:h-full sm:min-h-[15rem] sm:rounded-l-md sm:rounded-tr-none sm:border-b-0 sm:border-r"
            />
          </div>
          <div className="min-w-0 flex-1 p-5">
            <button
              onClick={() => openEditor()}
              aria-haspopup="dialog"
              className="block w-full cursor-pointer text-left"
            >
              <h3 className="display text-2xl font-medium leading-tight text-cream">
                {post.title}
              </h3>
            </button>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {headerBadges}
            </div>
            {post.meta_description ? (
              <p className="mt-3 text-sm leading-relaxed text-cream-muted">
                {post.meta_description}
              </p>
            ) : null}
            <div className="mt-3">
              <ArticleMeta post={post} />
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => openEditor()}>
                <Icons.pen /> Прегледай и редактирай
              </Button>
              {post.status !== "published" && !post.cover_image_url ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={generateHero}
                  disabled={!!busy}
                >
                  {busy === "hero" ? (
                    <Icons.loader className="animate-spin" />
                  ) : (
                    <Icons.image />
                  )}
                  Заглавно изображение
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      ) : variant === "grid" ? (
        /* Compact editorial card for the 2-up grid: cover panel on the LEFT
           (real cover or placeholder), title + meta on the RIGHT. Pure drafts
           with no cover stay text-only — the visual comes once they advance. */
        <button
          onClick={() => openEditor()}
          aria-haspopup="dialog"
          className="flex w-full cursor-pointer text-left"
        >
          {post.cover_image_url || post.status !== "draft" ? (
            <div className="w-[32%] shrink-0">
              <CoverVisual
                post={post}
                className="h-full min-h-[6.5rem] w-full rounded-l-md border-r border-line"
              />
            </div>
          ) : null}
          <div className="min-w-0 flex-1 p-4">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {headerBadges}
            </div>
            <h3 className="display text-base font-medium leading-snug text-cream">
              {post.title}
            </h3>
            <div className="mt-2">
              <ArticleMeta post={post} />
            </div>
          </div>
        </button>
      ) : (
        /* Default compact list row. */
        <button
          onClick={() => openEditor()}
          aria-haspopup="dialog"
          className="w-full flex items-start justify-between gap-3 p-4 text-left cursor-pointer"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm text-cream font-medium leading-snug">
                {post.title}
              </span>
              {headerBadges}
            </div>
            <div className="mt-1.5">
              <ArticleMeta post={post} />
            </div>
          </div>
          <Icons.pen className="size-4 text-cream-faint shrink-0 mt-1" />
        </button>
      )}

      {/* ----------------------------------------------------------------- */}
      {/* Edit window: settings rail (left) + the article itself (right)     */}
      {/* ----------------------------------------------------------------- */}
      <Dialog.Root
        open={open}
        onOpenChange={(o) => {
          if (busy) return;
          if (!o) void closeEditor();
          else setOpen(true);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-ink/80 backdrop-blur-sm" />
          <Dialog.Content
            className="fixed left-1/2 top-1/2 z-50 flex h-[94dvh] w-[calc(100%-1rem)] max-w-[1320px] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-line-strong bg-ink-2 shadow-2xl"
            // Typing happens inside the article: a stray outside tap must not close it.
            onInteractOutside={(e) => e.preventDefault()}
            onEscapeKeyDown={(e) => busy && e.preventDefault()}
          >
            {/* ── Header ──────────────────────────────────────────────── */}
            <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-5 py-2">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brass/10 text-brass">
                <Icons.pen className="size-4" />
              </span>
              <Dialog.Title className="min-w-0 flex-1 truncate text-[15px] font-medium text-cream">
                {post.title}
              </Dialog.Title>
              <SaveStatus state={saveState} autosave={autosave} />
              {!autosave && unsaved && saveState.kind !== "conflict" ? (
                <Button size="sm" variant="secondary" onClick={() => void saveNow()} disabled={!!busy || saveState.kind === "saving"}>
                  <Icons.check /> Запази
                </Button>
              ) : null}
              <div className="hidden shrink-0 items-center gap-2 sm:flex">{headerBadges}</div>
              <button
                aria-label="Затвори"
                disabled={!!busy}
                onClick={() => void closeEditor()}
                className="-m-2.5 shrink-0 cursor-pointer p-2.5 text-cream-faint transition-colors hover:text-cream disabled:opacity-40"
              >
                <Icons.x className="size-5" />
              </button>
            </header>

            {/* ── Body: settings rail (left) + the article (right) ─────── */}
{/* ── Body: settings rail (left) + the article (right) ─────── */}
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
              {/* LEFT — Google, category + tags, cover, brief (folded). On a
                  phone it goes BELOW the article, so typing is the first thing. */}
              <div className="order-last w-full shrink-0 space-y-5 border-t border-line bg-ink p-4 lg:order-first lg:w-[360px] lg:overflow-y-auto lg:border-r lg:border-t-0">
                {isPublished ? (
                  <section className="space-y-2 rounded-xl border border-line bg-surface p-4 text-[11px]">
                    <p className={SECTION_CLS}>Публикувана статия</p>
                    <Field label="Уеб адрес" value={post.slug} />
                    {post.cloudcart_post_id ? (
                      <Field label="Статия в CloudCart" value={`№${post.cloudcart_post_id}`} />
                    ) : null}
                    <p className="pt-1 leading-relaxed text-cream-faint">
                      Промените се пазят тук с „Запази". На сайта влизат след „Обнови на сайта"
                      (с правописна проверка).
                    </p>
                  </section>
                ) : null}

                <section className="space-y-3">
                  <p className={SECTION_CLS}>Как ще изглежда в Google</p>
                  <GooglePreview title={metaTitle || post.title} description={metaDescription} slug={post.slug} />
                  <div>
                    <label htmlFor={metaTitleId} className="mb-1.5 flex items-baseline justify-between text-[12px] font-medium text-cream">
                      Заглавие
                      <span className={`mono-num text-[11px] font-normal ${metaTitle.length > 70 ? "text-warning" : metaTitle.length > 0 ? "text-success" : "text-cream-faint"}`}>
                        {metaTitle.length} / 70
                      </span>
                    </label>
                    <textarea
                      id={metaTitleId}
                      value={metaTitle}
                      onChange={(e) => setMetaTitle(e.target.value.replace(/\n/g, " "))}
                      rows={2}
                      className={`${INPUT_CLS} resize-none leading-snug`}
                    />
                    {metaTitle.length > 70 ? (
                      <p className="mt-1 text-[11px] text-warning">Google може да отреже заглавието.</p>
                    ) : null}
                  </div>
                  <div>
                    <label htmlFor={metaDescId} className="mb-1.5 flex items-baseline justify-between text-[12px] font-medium text-cream">
                      Описание
                      <span className={`mono-num text-[11px] font-normal ${metaDescription.length > 160 ? "text-warning" : metaDescription.length >= 120 ? "text-success" : "text-cream-faint"}`}>
                        {metaDescription.length} / 160
                      </span>
                    </label>
                    <textarea
                      id={metaDescId}
                      value={metaDescription}
                      onChange={(e) => setMetaDescription(e.target.value.replace(/\n/g, " "))}
                      rows={4}
                      className={`${INPUT_CLS} resize-none leading-snug`}
                    />
                  </div>
                </section>

                <section className="space-y-3 border-t border-line pt-4">
                  <p className={SECTION_CLS}>Категория и тагове</p>
                  <div>
                    <label htmlFor={categoryId} className={LABEL_CLS}>
                      Категория
                    </label>
                    <input
                      id={categoryId}
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className={INPUT_CLS}
                    />
                  </div>
                  <div>
                    <label htmlFor={tagsId} className={LABEL_CLS}>
                      Тагове
                    </label>
                    <TagChips value={tagsText} onChange={setTagsText} inputId={tagsId} />
                  </div>
                </section>

                {editable ? (
                  <section className="space-y-3 border-t border-line pt-4">
                    <p className={SECTION_CLS}>Корица</p>
                    {post.cover_image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element -- storage cover
                      <img
                        src={post.cover_image_url}
                        alt="Корицата на статията"
                        className="aspect-[3/2] w-full rounded-lg border border-line object-cover"
                      />
                    ) : (
                      <CoverPlaceholder className="aspect-[3/2] w-full rounded-lg border border-line" />
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <Button variant="secondary" size="sm" onClick={() => setPicker({ mode: "cover" })} disabled={!!busy}>
                        <Icons.image /> Снимка на продукт
                      </Button>
                      <Button variant="secondary" size="sm" onClick={generateHero} disabled={!!busy}>
                        {busy === "hero" ? <Icons.loader className="animate-spin" /> : <Icons.sparkles />}
                        Нова с AI
                      </Button>
                    </div>
                    <p className="text-[10px] leading-relaxed text-cream-faint">
                      Снимка на продукт: веднага и без разход. Нова с AI: 1–10 мин, нов разход.
                      Текстът и ръчните промени остават.
                    </p>
                  </section>
                ) : null}

                {editable ? (
                  <details className="group border-t border-line pt-4">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
                      <span className="min-w-0">
                        <span className={`block ${SECTION_CLS}`}>Бриф</span>
                        <span className="mt-0.5 block truncate text-[12px] text-cream-muted">
                          {topic} · {postTypeLabel(briefType)}
                          {cluster ? ` · ${cluster}` : ""}
                        </span>
                      </span>
                      <Icons.chevronDown className="size-4 shrink-0 text-cream-faint transition-transform group-open:rotate-180" />
</summary>
                    <div className="mt-3 space-y-3">
                      <p className="text-[11px] leading-relaxed text-cream-faint">
                        Трябва само ако искаш статията да се напише наново. Регенерирането заменя
                        целия текст, включително ръчните промени.
                      </p>
                      <div>
                        <label htmlFor={topicId} className={LABEL_CLS}>
                          Тема / работно заглавие
                        </label>
                        <input id={topicId} value={topic} onChange={(e) => setTopic(e.target.value)} className={INPUT_CLS} />
                      </div>
                      <div>
                        <label htmlFor={keywordId} className={LABEL_CLS}>
                          Основна ключова дума
                        </label>
                        <input id={keywordId} value={keyword} onChange={(e) => setKeyword(e.target.value)} className={INPUT_CLS} />
                      </div>
                      <div>
                        <span id={typeLabelId} className={LABEL_CLS}>
                          Тип статия
                        </span>
                        <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby={typeLabelId}>
                          {TYPE_OPTIONS.map((t) => (
                            <button
                              key={t.value}
                              type="button"
                              onClick={() => setBriefType(t.value)}
                              aria-pressed={briefType === t.value}
                              className={`min-h-10 cursor-pointer rounded-md border px-2.5 py-1.5 text-xs transition-colors lg:min-h-0 ${
                                briefType === t.value
                                  ? "border-brass bg-brass text-white"
                                  : "border-line-strong bg-surface text-cream-muted hover:border-brass hover:text-brass-strong"
                              }`}
                            >
                              {t.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <label htmlFor={clusterId} className={LABEL_CLS}>
                          Клъстър
                        </label>
                        <select
                          id={clusterId}
                          value={cluster}
                          onChange={(e) => setCluster(e.target.value)}
                          className={`${INPUT_CLS} [color-scheme:light]`}
                        >
                          <option value="">—</option>
                          {CLUSTERS.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <span id={groupsLabelId} className={LABEL_CLS}>
                          Продуктови типове (празно = сезонни)
                        </span>
                        <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby={groupsLabelId}>
                          {Object.keys(TYPE_GROUPS).map((g) => (
                            <button
                              key={g}
                              type="button"
                              onClick={() => toggleType(g)}
                              aria-pressed={typesFilter.includes(g)}
                              className={`min-h-10 cursor-pointer rounded-full border px-2.5 py-1 text-[11px] transition-colors lg:min-h-0 ${
                                typesFilter.includes(g)
                                  ? "border-brass/40 bg-brass/10 text-brass-strong"
                                  : "border-line-strong bg-surface text-cream-muted hover:border-brass hover:text-brass-strong"
                              }`}
                            >
                              {g}
                            </button>
                          ))}
                        </div>
                      </div>
                      <Button size="sm" onClick={regenerate} disabled={!briefDirty || !!busy} className="w-full">
                        {busy === "regenerate" ? <Icons.loader className="animate-spin" /> : <Icons.sparkles />}
                        Регенерирай статия и изображение
                      </Button>
<p className="text-[10px] leading-relaxed text-cream-faint">
                        {briefDirty
                          ? "Пише текста наново по брифа и прави ново заглавно изображение (1–4 мин, нов разход)."
                          : "Промени нещо в брифа, за да отключиш регенерирането."}
                      </p>
                    </div>
                  </details>
                ) : null}
              </div>

              {/* RIGHT — state, then the article itself (always editable). */}
              <div className="flex min-h-fit flex-1 flex-col gap-3 p-4 lg:min-h-0 lg:overflow-y-auto lg:p-5">
                {saveState.kind === "conflict" ? (
                  <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-danger/40 bg-danger/5 px-4 py-3 text-[13px] text-cream">
                    <Icons.alert className="size-4 shrink-0 text-danger" />
                    <span className="min-w-0 flex-1">{saveState.message}</span>
                    <Button size="sm" variant="secondary" onClick={reloadLatest}>
                      <Icons.refresh /> Зареди последната версия
                    </Button>
                  </div>
                ) : saveState.kind === "error" ? (
                  <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-danger/40 bg-danger/5 px-4 py-3 text-[13px] text-cream">
                    <Icons.alert className="size-4 shrink-0 text-danger" />
                    <span className="min-w-0 flex-1">{saveState.message}</span>
                    <Button size="sm" variant="secondary" onClick={() => void saveNow()}>
                      <Icons.refresh /> Опитай пак
                    </Button>
                  </div>
                ) : null}

                {warnings.length > 0 ? (
                  <div className="space-y-1.5">
                    {warnings.map((w) => (
                      <div key={w} className="rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-[11px] text-cream-muted">
                        ⚠ {w}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 self-start rounded-full border border-success/30 bg-success/5 px-3 py-1 text-[11px] font-medium text-success">
                    <Icons.check className="size-3.5 shrink-0" aria-hidden />
                    Минава прегледа по стандарта
                  </div>
                )}

                {danniTokens.length > 0 ? (
                  <div className="space-y-3 rounded-md border border-warning/40 bg-warning/5 p-3">
                    <p className="text-[11px] leading-relaxed text-cream">
                      Непопълнени данни в текста ({danniTokens.length}). Агентът не измисля
                      числа — попълни реалната стойност и тя влиза в статията веднага.
                    </p>
                    {danniTokens.map((t) => (
                      <TokenFillForm
                        key={t.token}
                        hint={t.hint}
                        disabled={!!busy}
                        onFill={(v) => fillToken(t.token, v)}
                      />
                    ))}
                  </div>
                ) : null}

                <ManualArticleEditor
                  key={editorKey}
                  ref={editorRef}
                  body={editorBody}
                  title={post.title}
                  disabled={!!busy || saveState.kind === "conflict"}
                  onChange={scheduleSave}
                  onSwapProduct={(index, bestFor, rank) => setPicker({ mode: "product", index, bestFor, rank })}
                  onChangeCover={editable ? () => setPicker({ mode: "cover" }) : null}
                />

{/* The whole-article AI rewrite stays, folded: it starts from the
                    AI's last version, so hand edits are lost — said plainly. */}
                <details className="group rounded-xl border border-line bg-surface">
                  <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
                    <Icons.sparkles className="size-4 text-brass" />
                    <span className="flex-1 text-[13px] font-medium text-cream">Пренапиши цялата статия с AI</span>
                    <Icons.chevronDown className="size-4 text-cream-faint transition-transform group-open:rotate-180" />
                  </summary>
                  <div className="space-y-2 border-t border-line px-4 pb-4 pt-3">
                    <p className="rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-[11px] leading-relaxed text-cream">
                      Пише цялата статия наново от последната AI версия. Ръчните промени, сменените
                      продукти и редакциите в таблиците НЕ се пазят. За малки промени пиши направо в текста.
                    </p>
                    <textarea
                      value={rewrite}
                      onChange={(e) => setRewrite(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && rewrite.trim() && !busy) revise();
                      }}
                      rows={2}
                      disabled={!!busy}
                      placeholder="напр. Скъси увода, добави абзац за температура на сервиране и направи тона по-топъл."
                      className={`${INPUT_CLS} resize-y`}
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {REWRITE_HINTS.map((h) => (
                        <button
                          key={h}
                          type="button"
                          onClick={() => addRewriteHint(h)}
                          disabled={!!busy}
                          className="cursor-pointer rounded-full border border-line-strong bg-surface px-2.5 py-1 text-[11px] text-cream-muted transition-colors hover:border-brass hover:text-brass-strong disabled:opacity-50"
                        >
                          {h}
                        </button>
                      ))}
                    </div>
                    <Button size="sm" onClick={revise} disabled={!rewrite.trim() || !!busy} className="w-full">
                      {busy === "revise" ? <Icons.loader className="animate-spin" /> : <Icons.sparkles />}
                      Пренапиши цялата статия
                    </Button>
                    <p className="text-[10px] leading-relaxed text-cream-faint">
                      Запазва корицата и продуктите, освен ако не поискаш друго (1–3 мин, нов разход).
                    </p>
<p className="text-[10px] leading-relaxed text-cream-faint">
                      Запазва корицата и продуктите, освен ако не поискаш друго (1–3 мин, нов разход).
                    </p>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={proofread}
                      disabled={!!busy}
                      className="mt-3 w-full"
                    >
                      {busy === "proofread" ? <Icons.loader className="animate-spin" /> : <Icons.check />}
                      Провери правописа
                    </Button>
                    <p className="mt-1.5 text-[10px] leading-relaxed text-cream-faint">
                      Поправя правописни грешки и тиретата, без да променя съдържанието
                      {isPublished ? "; поправката отива и в магазина" : ""} (около минута, малък разход).
                    </p>
                  </div>
                </details>

                {notice ? (
                  <div role="status" className="rounded-md border border-brass/30 bg-brass/5 p-3 text-xs text-cream-muted">
                    {busy ? <Icons.loader className="mr-1.5 inline size-3.5 animate-spin text-brass" /> : null}
                    {notice}
                  </div>
                ) : null}
                {error ? (
                  <div role="alert" className="rounded-md border border-danger/30 bg-danger/5 p-3 text-xs text-cream-muted">
                    <Icons.x className="mr-1.5 inline size-3.5 text-danger" />
                    {error}
                  </div>
                ) : null}
              </div>
            </div>

            {/* ── Action bar ──────────────────────────────────────────── */}
            <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line bg-ink-2 px-5 py-3">
              {post.status !== "published" ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={discard}
                  disabled={!!busy}
                  className="text-danger hover:bg-danger/10 hover:text-danger"
                >
                  {busy === "delete" ? <Icons.loader className="animate-spin" /> : <Icons.trash />}
                  Изтрий
                </Button>
              ) : null}
              {savedSinceOpen ? (
                <Button variant="ghost" size="sm" onClick={restoreOpened} disabled={!!busy}>
                  {busy === "restore" ? <Icons.loader className="animate-spin" /> : <Icons.undo />}
                  Върни както беше при отварянето
                </Button>
              ) : null}
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <Button variant="ghost" size="sm" onClick={copyHtml}>
                  {copied ? <Icons.check /> : <Icons.copy />}
                  {copied ? "Копирано" : "Копирай HTML"}
                </Button>
                {post.status !== "published" ? (
                  <Button size="sm" onClick={() => void openPublishDialog()} disabled={!!busy || saveState.kind === "conflict"}>
                    {busy === "publish" ? <Icons.loader className="animate-spin" /> : <Icons.upload />}
                    {publishLive ? "Публикувай в CloudCart" : "Тестово публикуване"}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    onClick={openUpdateDialog}
                    disabled={!!busy || unsaved}
                    title={unsaved ? "Първо запази промените" : undefined}
                  >
                    {busy === "update" ? <Icons.loader className="animate-spin" /> : <Icons.upload />}
                    {publishLive ? "Обнови на сайта" : "Тестово обновяване"}
                  </Button>
                )}
              </div>
            </footer>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <ProductPicker
        open={picker !== null}
        onOpenChange={(o) => !o && setPicker(null)}
        busy={pickerBusy}
        title={picker?.mode === "product" ? "Смени продукта" : "Смени корицата"}
        description={
          picker?.mode === "product"
            ? "Избери бутилка от каталога. Снимката, името, цената и линкът идват от магазина. Редът „Най-добър за“ остава."
            : "Избери снимка на продукт. Тя става снимката в статията и корицата в списъка (с името на статията и логото). Без разход."
        }
        quickPicks={picker?.mode === "cover" ? coverPhotos : []}
        quickLabel="Продуктите в статията"
        onPick={(p) => void (picker?.mode === "product" ? pickProduct(p) : pickCover(p))}
      />
      <Dialog.Root open={confirmOpen} onOpenChange={setConfirmOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[60] bg-ink/80 backdrop-blur-sm" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-[60] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-line-strong bg-ink-2 shadow-2xl overflow-hidden">
            <header className="flex items-center justify-between border-b border-line px-5 h-14">
              <Dialog.Title className="flex items-center gap-2 text-sm text-cream">
                <Icons.upload className="size-4 text-brass" />
                {confirmMode === "update"
                  ? publishLive
                    ? "Обновяване на статията на сайта"
                    : "Тестово обновяване"
                  : publishLive
                    ? "Публикуване в блога"
                    : "Тестово публикуване"}
              </Dialog.Title>
              <Dialog.Close asChild>
                <button
                  aria-label="Затвори"
                  className="-m-2.5 p-2.5 text-cream-faint hover:text-cream transition-colors cursor-pointer"
                >
                  <Icons.x className="size-5" />
                </button>
              </Dialog.Close>
            </header>

            <div className="p-5 space-y-4">
              {hasUnfilledPlaceholder ? (
                <Dialog.Description className="rounded-md border border-danger/30 bg-danger/5 p-3 text-xs text-cream-muted">
                  <Icons.x className="inline size-3.5 mr-1.5 text-danger" />
                  Статията съдържа непопълнено поле [ДАННИ]. Попълни го от
                  формите „Непопълнени данни“ в картата преди публикуване.
                </Dialog.Description>
              ) : (
                <>
                  <ModeBanner live={publishLive} />
                  <Dialog.Description className="text-xs text-cream-muted leading-relaxed">
                    {confirmMode === "update" ? (
                      publishLive ? (
                        <>
                          Запазената тук версия на „{post.title}“ заменя текста
                          на сайта веднага. Уеб адресът не се променя. Преди
                          изпращане минава правописна проверка.
                        </>
                      ) : (
                        <>
                          Тестов режим: сайтът няма да се промени, показва се
                          само какво би се случило при реално обновяване.
                        </>
                      )
                    ) : publishLive ? (
                      <>
                        „{post.title}“ се публикува в блога на магазина и става
                        активна веднага, видима е на сайта още щом натиснеш
                        „Публикувай“. Преди изпращане минава правописна проверка.
                      </>
                    ) : (
                      <>
                        Тестов режим: „{post.title}“ няма да отиде в магазина,
                        показва се само какво би се случило при реално
                        публикуване.
                      </>
                    )}
                  </Dialog.Description>

                  {warnings.length > 0 ? (
                    <div className="space-y-2">
                      <p className="text-[11px] uppercase tracking-wider text-cream-faint">
                        Отворени предупреждения ({warnings.length})
                      </p>
                      <div className="space-y-1.5 max-h-40 overflow-y-auto">
                        {warnings.map((w) => (
                          <div
                            key={w}
                            className="rounded-md border-l-2 border-warning bg-warning/5 px-3 py-2 text-[11px] text-cream-muted"
                          >
                            ⚠ {w}
                          </div>
                        ))}
                      </div>
                      <label className="flex items-center gap-2 text-xs text-cream cursor-pointer">
                        <input
                          type="checkbox"
                          checked={warningsReviewed}
                          onChange={(e) => setWarningsReviewed(e.target.checked)}
                          className="size-3.5 accent-brass"
                        />
                        Прегледах предупрежденията
                      </label>
                    </div>
                  ) : (
                    <p className="text-[11px] text-success">
                      ✓ Преминава прегледа по стандарта.
                    </p>
                  )}
                </>
              )}
            </div>

            <footer className="border-t border-line px-5 py-3 flex items-center justify-end gap-2">
              <Dialog.Close asChild>
                <Button variant="ghost" size="sm">
                  {hasUnfilledPlaceholder ? "Затвори" : "Откажи"}
                </Button>
              </Dialog.Close>
              {!hasUnfilledPlaceholder ? (
                <Button
                  size="sm"
                  onClick={confirmMode === "update" ? updateLive : publish}
                  disabled={warnings.length > 0 && !warningsReviewed}
                >
                  <Icons.upload />
                  {confirmMode === "update"
                    ? publishLive
                      ? "Обнови на сайта"
                      : "Тестово обновяване"
                    : publishLive
                      ? "Публикувай"
                      : "Тестово публикуване"}
                </Button>
              ) : null}
            </footer>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

/** One [ДАННИ: …] placeholder → label (the agent's hint) + value + „Попълни“. */
function TokenFillForm({
  hint,
  disabled,
  onFill,
}: {
  hint: string;
  disabled: boolean;
  onFill: (value: string) => void;
}) {
  const id = React.useId();
  const [value, setValue] = React.useState("");
  const ready = !disabled && value.trim().length > 0;
  return (
    <div>
      <label htmlFor={id} className="text-[11px] text-cream-muted block mb-1.5">
        {hint || "Стойност"}
      </label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && ready && onFill(value)}
          className="flex-1 rounded-md border border-line bg-surface/40 px-3 py-2 text-xs text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60"
        />
        <Button variant="secondary" size="sm" onClick={() => onFill(value)} disabled={!ready}>
          <Icons.check /> Попълни
        </Button>
      </div>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2 min-w-0">
      <span className="text-cream-faint shrink-0">{label}:</span>
      <span className="text-cream-muted truncate" title={value}>
        {value}
      </span>
    </div>
  );
}
