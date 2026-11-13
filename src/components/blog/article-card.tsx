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
import { ManualArticleEditor } from "@/components/blog/manual-editor";
import {
  CLUSTERS,
  POST_TYPES,
  TYPE_GROUPS,
  type PostType,
} from "@/lib/blog-standard";
import type { BlogPostRow } from "@/lib/blog";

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
    return "Системата още не е настроена докрай. Свържи се с Anchor Media.";
  }
  return fallback;
}

function previewDoc(body: string): string {
  return (
    "<!doctype html><html lang='bg'><head><meta charset='utf-8'></head>" +
    "<body style='background:#fff;font-family:-apple-system,Segoe UI,Arial,sans-serif;padding:20px;margin:0'>" +
    body +
    "</body></html>"
  );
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

  // SEO + body drafts (pre-filled from the stored row). The body draft is what
  // the [ДАННИ:] fill-in forms operate on, so unsaved manual edits are never
  // clobbered by a fill — the whole draft is saved together.
  const [metaTitle, setMetaTitle] = React.useState(post.meta_title ?? "");
  const [metaDescription, setMetaDescription] = React.useState(post.meta_description ?? "");
  const [category, setCategory] = React.useState(post.category ?? "");
  const [tagsText, setTagsText] = React.useState((post.tags ?? []).join(", "));
  const [bodyDraft, setBodyDraft] = React.useState(post.body_html);

  // Free-text „Пренапиши с AI" instructions — how the operator wants the post
  // rewritten. Cleared once a revision lands.
  const [rewrite, setRewrite] = React.useState("");

  // „Редактирай ръчно" — the preview becomes a WYSIWYG editor. `manualDirty`
  // guards closing the modal with unsaved hand edits.
  const [manual, setManual] = React.useState(false);
  const [manualDirty, setManualDirty] = React.useState(false);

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

  // The server re-renders the row outside this editor (regenerate, image step,
  // save) — when the stored body moves, re-sync the whole form to server truth.
  // React's "adjust state during render" pattern; same-value sets are no-ops.
  const [seenBody, setSeenBody] = React.useState(post.body_html);
  if (post.body_html !== seenBody) {
    setSeenBody(post.body_html);
    setBodyDraft(post.body_html);
    setMetaTitle(post.meta_title ?? "");
    setMetaDescription(post.meta_description ?? "");
    setCategory(post.category ?? "");
    setTagsText((post.tags ?? []).join(", "));
    setTopic(post.brief?.topic ?? post.title);
    setKeyword(post.brief?.keyword ?? post.keyword);
    setBriefType((post.brief?.type ?? post.post_type) as PostType);
    setCluster(post.brief?.cluster ?? post.cluster ?? "");
    setTypesFilter(post.brief?.typesFilter ?? []);
  }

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
  // Published posts keep their brief (no regenerate: new products/cover would
  // replace a live article wholesale), but SEO fields and „Пренапиши с AI“ stay
  // open. Their edits sit in the panel until „Обнови на сайта“ pushes them.
  const isPublished = post.status === "published";
  const editable = !isPublished;
  const [confirmMode, setConfirmMode] = React.useState<"publish" | "update">("publish");
  // Unfilled "[ДАННИ: …]" placeholder = the draft is incomplete; publishing
  // is blocked entirely until it is filled in via the fill-in forms below.
  const hasUnfilledPlaceholder = post.body_html.includes("[ДАННИ:");

  // Unique unfilled tokens in the CURRENT draft → one mini-form each.
  const danniTokens = React.useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{ token: string; hint: string }> = [];
    for (const m of bodyDraft.matchAll(DANNI_RE)) {
      if (seen.has(m[0])) continue;
      seen.add(m[0]);
      out.push({ token: m[0], hint: m[1].trim() });
    }
    return out;
  }, [bodyDraft]);

  // Dirty tracking: the brief unlocks „Регенерирай"; SEO/HTML unlocks „Запази".
  const briefDirty =
    topic.trim() !== (baseTopic ?? "").trim() ||
    keyword.trim() !== (baseKeyword ?? "").trim() ||
    briefType !== baseType ||
    (cluster || "") !== (baseCluster || "") ||
    [...typesFilter].sort().join("|") !== [...baseTypes].sort().join("|");
  const saveDirty =
    metaTitle !== (post.meta_title ?? "") ||
    metaDescription !== (post.meta_description ?? "") ||
    category !== (post.category ?? "") ||
    tagsText !== (post.tags ?? []).join(", ") ||
    bodyDraft !== post.body_html;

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

  // Submit, then poll every 5s until both images are stored (lib/blog-image-client),
  // so a slow kie.ai queue never times out one long request.
  const generateHero = async () => {
    if (busy) return;
    setBusy("hero");
    setError(null);
    setNotice("Генерира се заглавно изображение (1–10 мин)…");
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

  /** Shared tail of every editor save: sync the draft to the SANITISED body
   *  the server actually stored, confirm, refresh the server props. */
  const afterSave = (data: Record<string, unknown>, fallbackBody: string) => {
    const saved = data.post as { body_html?: unknown } | undefined;
    setBodyDraft(typeof saved?.body_html === "string" ? saved.body_html : fallbackBody);
    setNotice(
      isPublished
        ? "Запазено в панела. На сайта влиза след „Обнови на сайта“."
        : "Запазено.",
    );
    router.refresh();
  };

  /** One line about what the Bulgarian proofread changed before sending. */
  const proofreadNote = (data: Record<string, unknown>): string => {
    const n = Array.isArray(data.proofread_fixes) ? data.proofread_fixes.length : 0;
    return n > 0 ? ` Правописната проверка поправи ${n} ${n === 1 ? "място" : "места"}.` : "";
  };

  const saveEdits = async () => {
    const data = await call("save", {
      url: `/api/blog/${post.id}`,
      method: "PATCH",
      body: {
        meta_title: metaTitle.trim() || null,
        meta_description: metaDescription.trim() || null,
        category: category.trim() || null,
        tags: tagsText.split(",").map((t) => t.trim()).filter(Boolean),
        // Only when it changed: an SEO-only save must not round-trip the
        // rendered body through the sanitiser (and then push it live on an update).
        ...(bodyDraft !== post.body_html ? { body_html: bodyDraft } : {}),
      },
    });
    if (data?.ok) afterSave(data, bodyDraft);
  };

  /** Replace ONE exact [ДАННИ: …] token (every occurrence of it) in the
   *  current draft and persist the whole body in the same PATCH. */
  const fillToken = async (token: string, value: string) => {
    const v = value.trim();
    if (!v) return;
    const nextBody = bodyDraft.split(token).join(v);
    const data = await call("save", {
      url: `/api/blog/${post.id}`,
      method: "PATCH",
      body: { body_html: nextBody },
    });
    if (data?.ok) afterSave(data, nextBody);
  };

  /** „Редактирай ръчно" → „Запази": the editor hands back the full body (locked
   *  blocks already restored verbatim); it goes through the same PATCH and
   *  sanitiser as every other body save. Published posts: stored in the panel,
   *  live only after „Обнови на сайта" (never pushed from here). */
  const saveManual = async (html: string, restoredBlocks: number): Promise<boolean> => {
    const data = await call("manual", {
      url: `/api/blog/${post.id}`,
      method: "PATCH",
      body: { body_html: html },
    });
    if (!data?.ok) return false;
    afterSave(data, html);
    if (restoredBlocks > 0) {
      setNotice(
        (isPublished
          ? "Запазено в панела. На сайта влиза след „Обнови на сайта“."
          : "Запазено.") +
          " Блоковете, които не се редактират ръчно (снимка, продукти), са върнати на мястото си.",
      );
    }
    setManualDirty(false);
    setManual(false);
    return true;
  };

  const cancelManual = () => {
    setManualDirty(false);
    setManual(false);
  };

  const toggleType = (g: string) =>
    setTypesFilter((cur) => (cur.includes(g) ? cur.filter((x) => x !== g) : [...cur, g]));

  /** „Регенерирай" — rewrite the article from the edited brief, then repaint the
   *  cover/hero. Two requests (each AI step runs for minutes); progress rides a
   *  non-blocking sonner toast so the modal stays usable. */
  const regenerate = async () => {
    if (busy || !briefDirty) return;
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
          humanizeError(
            imgErr.message,
            "Статията е пренаписана, но няма кредити за изображението.",
          ),
          { id: tid },
        );
      } else if (imgErr) {
        // Say WHY (the server sends a plain-Bulgarian reason, e.g. kie.ai busy).
        const why = humanizeError(imgErr.message, "");
        toast.warning(
          `Статията е пренаписана, но изображението не се получи${why ? `: ${why}` : "."} Пробвай бутона „Заглавно изображение“.`,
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

  /** „Пренапиши с AI" — hand the current article + the operator's plain-language
   *  instructions to the model and rewrite it in place. One request; the cover is
   *  kept (a wording tweak shouldn't burn a fresh image). Progress rides a
   *  non-blocking sonner toast so the modal stays usable. */
  const revise = async () => {
    const instructions = rewrite.trim();
    if (busy || !instructions) return;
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
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? "Пренаписването не мина. Опитай пак след малко.");
      }
      setRewrite("");
      router.refresh();
      toast.success("Готово — статията е пренаписана по указанията.", { id: tid });
    } catch (e) {
      toast.error(
        humanizeError((e as Error).message, "Пренаписването не мина. Опитай пак след малко."),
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

  const openPublishDialog = () => {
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
    const data = await call("delete", { url: `/api/blog/${post.id}`, method: "DELETE" });
    if (data?.ok) {
      setOpen(false);
      router.refresh();
    }
  };

  const copyHtml = async () => {
    try {
      await navigator.clipboard.writeText(post.body_html);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Копирането се провали — селектирай ръчно от прегледа.");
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
              onClick={() => setOpen(true)}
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
              <Button size="sm" onClick={() => setOpen(true)}>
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
          onClick={() => setOpen(true)}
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
          onClick={() => setOpen(true)}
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
      {/* Edit modal: master (config) / detail (preview) + bottom action bar */}
      {/* ----------------------------------------------------------------- */}
      <Dialog.Root
        open={open}
        onOpenChange={(o) => {
          if (busy) return;
          if (!o && manual) {
            if (
              manualDirty &&
              !window.confirm("Има незапазени ръчни промени. Да затворя ли без запазване?")
            ) {
              return;
            }
            cancelManual();
          }
          setOpen(o);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-ink/80 backdrop-blur-sm" />
          <Dialog.Content
            className="fixed left-1/2 top-1/2 z-50 flex h-[90dvh] w-[calc(100%-1.5rem)] max-w-6xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-line-strong bg-ink-2 shadow-2xl"
            // While hand-editing, only the X (with an unsaved-changes check)
            // or „Откажи" close the editor: no stray Esc / outside tap.
            onInteractOutside={(e) => (busy || manual) && e.preventDefault()}
            onEscapeKeyDown={(e) => (busy || manual) && e.preventDefault()}
          >
            {/* ── Header ──────────────────────────────────────────────── */}
            <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brass/10 text-brass">
                <Icons.pen className="size-4" />
              </span>
              <Dialog.Title className="min-w-0 flex-1 truncate text-[15px] font-medium text-cream">
                {post.title}
              </Dialog.Title>
              <div className="hidden shrink-0 items-center gap-2 sm:flex">{headerBadges}</div>
              <Dialog.Close asChild>
                <button
                  aria-label="Затвори"
                  disabled={!!busy}
                  className="shrink-0 -m-2.5 p-2.5 text-cream-faint transition-colors hover:text-cream disabled:opacity-40"
                >
                  <Icons.x className="size-5" />
                </button>
              </Dialog.Close>
            </header>

            {/* ── Body: config rail (left) + live preview (right) ─────── */}
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
              {/* LEFT — config rail: Бриф + SEO side by side (a container query,
                  so they sit as two columns whenever the rail is wide enough and
                  both stay visible without scrolling; they stack on narrow/mobile). */}
              <div className="@container w-full shrink-0 border-b border-line bg-ink p-4 lg:w-[56%] lg:max-w-[680px] lg:overflow-y-auto lg:border-b-0 lg:border-r">
                <div className="grid grid-cols-1 gap-4 @xl:grid-cols-2">
                    {/* Published: a details card (the live URL never changes) in
                        place of the brief, since regenerating would swap products
                        and cover under a live article. */}
                    {isPublished ? (
                      <section className="space-y-2 self-start rounded-xl border border-line bg-surface p-4 text-[11px]">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-brass">
                          Публикувана статия
                        </p>
                        <Field label="Уеб адрес" value={post.slug} />
                        {post.cloudcart_post_id ? (
                          <Field label="Статия в CloudCart" value={`№${post.cloudcart_post_id}`} />
                        ) : null}
                        <p className="pt-1 leading-relaxed text-cream-faint">
                          Промените в SEO полетата, ръчната редакция и „Пренапиши с AI“ се пазят тук.
                          На сайта влизат след „Обнови на сайта“ (с правописна проверка).
                        </p>
                      </section>
                    ) : (
                    /* Бриф card — the regeneration inputs */
                    <section className="space-y-3 self-start rounded-xl border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(40,30,20,0.04)]">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-brass">
                        Бриф
                      </p>
                      <div>
                        <label htmlFor={topicId} className={LABEL_CLS}>
                          Тема / работно заглавие
                        </label>
                        <input
                          id={topicId}
                          value={topic}
                          onChange={(e) => setTopic(e.target.value)}
                          className={INPUT_CLS}
                        />
                      </div>
                      <div>
                        <label htmlFor={keywordId} className={LABEL_CLS}>
                          Основна ключова дума
                        </label>
                        <input
                          id={keywordId}
                          value={keyword}
                          onChange={(e) => setKeyword(e.target.value)}
                          className={INPUT_CLS}
                        />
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
                              className={`min-h-10 rounded-md border px-2.5 py-1.5 text-xs transition-colors cursor-pointer lg:min-h-0 ${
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
                              className={`min-h-10 rounded-full border px-2.5 py-1 text-[11px] transition-colors cursor-pointer lg:min-h-0 ${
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
                      <Button
                        size="sm"
                        onClick={regenerate}
                        disabled={!briefDirty || !!busy || manual}
                        className="w-full"
                      >
                        {busy === "regenerate" ? (
                          <Icons.loader className="animate-spin" />
                        ) : (
                          <Icons.sparkles />
                        )}
                        Регенерирай статия и изображение
                      </Button>
                      <p className="text-[10px] leading-relaxed text-cream-faint">
                        {briefDirty
                          ? "Пренаписва текста по новия бриф и прави ново заглавно изображение (1–4 мин, нов разход)."
                          : "Промени нещо в брифа, за да отключиш регенерирането."}
                      </p>
                    </section>
                    )}

                    {/* SEO card — instant save, no regeneration */}
                    <section className="space-y-3 self-start rounded-xl border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(40,30,20,0.04)]">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-brass">
                        SEO
                      </p>
                      <div>
                        <label htmlFor={metaTitleId} className={LABEL_CLS}>
                          SEO заглавие
                        </label>
                        <input
                          id={metaTitleId}
                          value={metaTitle}
                          onChange={(e) => setMetaTitle(e.target.value)}
                          className={INPUT_CLS}
                        />
                        <p
                          className={`mt-1 text-[10px] ${metaTitle.length > 70 ? "text-warning" : "text-cream-faint"}`}
                        >
                          {metaTitle.length}/70 знака
                          {metaTitle.length > 70 ? " — Google може да отреже заглавието" : ""}
                        </p>
                      </div>
                      <div>
                        <label htmlFor={metaDescId} className={LABEL_CLS}>
                          SEO описание
                        </label>
                        <textarea
                          id={metaDescId}
                          value={metaDescription}
                          onChange={(e) => setMetaDescription(e.target.value)}
                          rows={3}
                          className={`${INPUT_CLS} resize-y`}
                        />
                        <p
                          className={`mt-1 text-[10px] ${metaDescription.length > 160 ? "text-warning" : "text-cream-faint"}`}
                        >
                          {metaDescription.length}/160 знака
                        </p>
                      </div>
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
                          Тагове (разделени със запетая)
                        </label>
                        <input
                          id={tagsId}
                          value={tagsText}
                          onChange={(e) => setTagsText(e.target.value)}
                          className={INPUT_CLS}
                        />
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={saveEdits}
                        disabled={!saveDirty || !!busy}
                        className="w-full"
                      >
                        {busy === "save" ? (
                          <Icons.loader className="animate-spin" />
                        ) : (
                          <Icons.check />
                        )}
                        Запази промените
                      </Button>
                    </section>
                </div>

              </div>

              {/* RIGHT — review state, preview, advanced HTML */}
              <div className="flex min-h-fit flex-1 flex-col gap-4 p-5 lg:min-h-0 lg:overflow-y-auto">
                {warnings.length > 0 ? (
                  <div className="space-y-1.5">
                    {warnings.map((w) => (
                      <div
                        key={w}
                        className="rounded-md border-l-2 border-warning bg-warning/5 px-3 py-2 text-[11px] text-cream-muted"
                      >
                        ⚠ {w}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 rounded-lg border border-success/30 bg-success/5 px-3.5 py-2.5 text-xs font-medium text-success">
                    <Icons.check className="size-4 shrink-0" aria-hidden />
                    Преминава прегледа по стандарта
                  </div>
                )}

                {editable && !manual && danniTokens.length > 0 ? (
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

                {manual ? (
                  <ManualArticleEditor
                    body={bodyDraft}
                    title={post.title}
                    saving={busy === "manual"}
                    onSave={saveManual}
                    onCancel={cancelManual}
                    onDirtyChange={setManualDirty}
                  />
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-cream-faint">
                        Преглед
                      </p>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setError(null);
                          setNotice(null);
                          setManual(true);
                        }}
                        disabled={!!busy}
                      >
                        <Icons.edit /> Редактирай ръчно
                      </Button>
                    </div>
                    <iframe
                      srcDoc={previewDoc(bodyDraft)}
                      sandbox=""
                      title={`Преглед: ${post.title}`}
                      className="min-h-[260px] w-full flex-1 rounded-lg border border-line bg-white"
                    />
                  </>
                )}

                {/* „Пренапиши с AI" — the modal's signature control. Tell it in
                    plain words how to change the post; it rewrites the article in
                    place (keeping the cover + product cards). Replaces the old raw
                    HTML editor — the operator never touches markup. Hidden while
                    hand-editing so the two can't overwrite each other. */}
                {!manual && (editable || isPublished) ? (
                  <section className="rounded-xl border border-brass/35 bg-brass/[0.06] p-4">
                    <div className="mb-1.5 flex items-center gap-2">
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-brass/15 text-brass">
                        <Icons.sparkles className="size-3.5" />
                      </span>
                      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-brass">
                        Пренапиши с AI
                      </p>
                    </div>
                    <p className="mb-2 text-[11px] leading-relaxed text-cream-faint">
                      Кажи с думи какво да променя в статията, останалото е автоматично.
                    </p>
                    <textarea
                      value={rewrite}
                      onChange={(e) => setRewrite(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && rewrite.trim() && !busy) {
                          revise();
                        }
                      }}
                      rows={2}
                      disabled={!!busy}
                      placeholder="напр. Скъси увода, добави абзац за температура на сервиране и направи тона по-топъл."
                      className={`${INPUT_CLS} resize-y`}
                    />
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {REWRITE_HINTS.map((h) => (
                        <button
                          key={h}
                          type="button"
                          onClick={() => addRewriteHint(h)}
                          disabled={!!busy}
                          className="rounded-full border border-line-strong bg-surface px-2.5 py-1 text-[11px] text-cream-muted transition-colors hover:border-brass hover:text-brass-strong disabled:opacity-50"
                        >
                          {h}
                        </button>
                      ))}
                    </div>
                    <Button
                      size="sm"
                      onClick={revise}
                      disabled={!rewrite.trim() || !!busy}
                      className="mt-3 w-full"
                    >
                      {busy === "revise" ? (
                        <Icons.loader className="animate-spin" />
                      ) : (
                        <Icons.sparkles />
                      )}
                      Пренапиши статията
                    </Button>
                    <p className="mt-1.5 text-[10px] leading-relaxed text-cream-faint">
                      Запазва заглавното изображение и продуктите, освен ако не поискаш друго
                      (1–3 мин, нов разход).
                    </p>
                  </section>
                ) : null}

                {notice ? (
                  <div
                    role="status"
                    className="rounded-md border border-brass/30 bg-brass/5 p-3 text-xs text-cream-muted"
                  >
                    {busy ? (
                      <Icons.loader className="mr-1.5 inline size-3.5 animate-spin text-brass" />
                    ) : null}
                    {notice}
                  </div>
                ) : null}
                {error ? (
                  <div
                    role="alert"
                    className="rounded-md border border-danger/30 bg-danger/5 p-3 text-xs text-cream-muted"
                  >
                    <Icons.x className="mr-1.5 inline size-3.5 text-danger" />
                    {error}
                  </div>
                ) : null}
              </div>
            </div>

            {/* ── Persistent action bar ───────────────────────────────── */}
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
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {post.status !== "published" && !post.cover_image_url ? (
                  <Button variant="ghost" size="sm" onClick={generateHero} disabled={!!busy}>
                    {busy === "hero" ? <Icons.loader className="animate-spin" /> : <Icons.image />}
                    Заглавно изображение
                  </Button>
                ) : null}
                <Button variant="ghost" size="sm" onClick={copyHtml}>
                  {copied ? <Icons.check /> : <Icons.copy />}
                  {copied ? "Копирано" : "Копирай HTML"}
                </Button>
                {post.status !== "published" ? (
                  <Button
                    size="sm"
                    onClick={openPublishDialog}
                    disabled={!!busy || manual}
                    title={manual ? "Първо запази или откажи ръчната редакция" : undefined}
                  >
                    {busy === "publish" ? <Icons.loader className="animate-spin" /> : <Icons.upload />}
                    {publishLive ? "Публикувай в CloudCart" : "Тестово публикуване"}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    onClick={openUpdateDialog}
                    disabled={!!busy || saveDirty || manual}
                    title={
                      manual
                        ? "Първо запази или откажи ръчната редакция"
                        : saveDirty
                          ? "Първо запази промените"
                          : undefined
                    }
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
