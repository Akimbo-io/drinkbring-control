"use client";

/**
 * One generated article: status, review-gate warnings, inline editor
 * (SEO fields + body HTML + [ДАННИ:] fill-in forms — the daily review job
 * closes its loop here), live preview (iframe srcdoc), copy-ready HTML, and
 * the action row — hero image → review flip → publish gate (confirmed +
 * master env switch).
 *
 * The publish mode (live vs test) is read server-side in the blog page and
 * passed down as `publishLive` — visible BEFORE the click, never as an env name.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { ModeBanner } from "@/components/ui/mode-badge";
import { POST_TYPES, type PostType } from "@/lib/blog-standard";
import type { BlogPostRow } from "@/lib/blog";

const STATUS_META: Record<BlogPostRow["status"], { label: string; tone: "neutral" | "warning" | "success" }> = {
  draft: { label: "чернова", tone: "neutral" },
  in_review: { label: "за преглед", tone: "warning" },
  published: { label: "публикувана", tone: "success" },
};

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

// Shared input idiom (same as the composer modal fields).
const INPUT_CLS =
  "w-full rounded-md border border-line bg-surface/40 px-3 py-2 text-xs text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60";

const LABEL_CLS = "text-[11px] uppercase tracking-wider text-cream-faint block mb-1.5";

// The generator leaves "[ДАННИ: <hint>]" where it refused to invent a number;
// the worker fills each one from a dedicated mini-form (no HTML digging).
const DANNI_RE = /\[ДАННИ:([^\]]*)\]/g;

/**
 * Collapsed-header presentation:
 *  - "row"      — the original compact list row (default, used elsewhere).
 *  - "featured" — the big editorial cover (lead article on /blog).
 *  - "grid"     — a 2-up editorial card (remaining articles on /blog).
 * The EXPANDED body and every action below are identical across variants, so
 * all working flows (editor, [ДАННИ:] forms, preview, publish gate) are shared.
 */
export type ArticleCardVariant = "row" | "featured" | "grid";

/** A striped "заглавно изображение" placeholder shown when a post has no cover
 *  image yet. Decorative only — the diagonal stripes are pure CSS. */
function CoverPlaceholder({ className }: { className?: string }) {
  return (
    <div
      className={`flex items-center justify-center border border-line bg-[repeating-linear-gradient(135deg,var(--color-surface-2)_0,var(--color-surface-2)_10px,transparent_10px,transparent_20px)] ${className ?? ""}`}
      aria-hidden
    >
      <span className="text-[10px] uppercase tracking-wider text-cream-faint">
        заглавно изображение
      </span>
    </div>
  );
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

  // Inline-editor drafts (pre-filled from the stored row). The body draft is
  // what the [ДАННИ:] fill-in forms operate on, so unsaved manual edits are
  // never clobbered by a fill — the whole draft is saved together.
  const [metaTitle, setMetaTitle] = React.useState(post.meta_title ?? "");
  const [metaDescription, setMetaDescription] = React.useState(post.meta_description ?? "");
  const [category, setCategory] = React.useState(post.category ?? "");
  const [tagsText, setTagsText] = React.useState((post.tags ?? []).join(", "));
  const [bodyDraft, setBodyDraft] = React.useState(post.body_html);

  // The server can re-render the body outside this editor (hero image step
  // rewrites the article) — when the stored body moves, the draft follows.
  // React's "adjust state during render" pattern; same-value sets are no-ops.
  const [seenBody, setSeenBody] = React.useState(post.body_html);
  if (post.body_html !== seenBody) {
    setSeenBody(post.body_html);
    setBodyDraft(post.body_html);
  }

  const metaTitleId = React.useId();
  const metaDescId = React.useId();
  const categoryId = React.useId();
  const tagsId = React.useId();
  const bodyId = React.useId();

  const status = STATUS_META[post.status];
  const warnings = post.warnings ?? [];
  const editable = post.status !== "published";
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

  const generateHero = async () => {
    setNotice("Генерира се заглавно изображение (1–4 мин)…");
    const data = await call("hero", { url: `/api/blog/${post.id}/image` });
    if (data?.ok) {
      setNotice(null);
      router.refresh();
    }
  };

  const flipStatus = async (next: "draft" | "in_review") => {
    const data = await call("status", {
      url: `/api/blog/${post.id}`,
      method: "PATCH",
      body: { status: next },
    });
    if (data?.ok) router.refresh();
  };

  /** Shared tail of every editor save: sync the draft to the SANITISED body
   *  the server actually stored, confirm, refresh the server props. */
  const afterSave = (data: Record<string, unknown>, fallbackBody: string) => {
    const saved = data.post as { body_html?: unknown } | undefined;
    setBodyDraft(typeof saved?.body_html === "string" ? saved.body_html : fallbackBody);
    setNotice("Запазено.");
    router.refresh();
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
        body_html: bodyDraft,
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

  const openPublishDialog = () => {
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
        `✓ Статия №${String(data.cloudcart_post_id)} в блога на магазина. Активира се ръчно от CloudCart администрацията.`,
      );
      router.refresh();
    }
  };

  const discard = async () => {
    if (!window.confirm(`Изтриване на черновата „${post.title}“?`)) return;
    const data = await call("delete", { url: `/api/blog/${post.id}`, method: "DELETE" });
    if (data?.ok) router.refresh();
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

  // The badge cluster shared by every variant's collapsed header.
  const headerBadges = (
    <>
      <Badge tone={status.tone}>{status.label}</Badge>
      {warnings.length > 0 && post.status !== "published" ? (
        <Badge tone="warning">{warnings.length} предупр.</Badge>
      ) : null}
      {post.cover_image_url ? <Badge tone="info">визуал</Badge> : null}
    </>
  );

  return (
    <div className="rounded-md border border-line bg-surface-2/40">
      {variant === "featured" ? (
        /* Editorial lead "cover": eyebrow, big serif title, badges, lead
           paragraph, meta line, then the two CTAs. "Прегледай и редактирай"
           expands the SAME accordion body below; "Заглавно изображение" runs
           the real image-gen action. */
        <div className="p-5">
          {!post.cover_image_url ? (
            <CoverPlaceholder className="mb-4 h-28 w-full rounded-md sm:h-32" />
          ) : null}
          {post.status === "in_review" ? (
            <p className="mb-2 text-[11px] uppercase tracking-[0.16em] text-brass">
              Чака твоя преглед
            </p>
          ) : null}
          <button
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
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
            <Button size="sm" onClick={() => setOpen((o) => !o)}>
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
      ) : variant === "grid" ? (
        /* Compact editorial card for the 2-up grid. */
        <button
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="block w-full cursor-pointer p-4 text-left"
        >
          {!post.cover_image_url && post.status !== "published" ? (
            <CoverPlaceholder className="mb-3 h-20 w-full rounded-md" />
          ) : null}
          <div className="mb-2 flex flex-wrap items-center gap-2">
            {headerBadges}
          </div>
          <h3 className="display text-base font-medium leading-snug text-cream">
            {post.title}
          </h3>
          <div className="mt-2">
            <ArticleMeta post={post} />
          </div>
        </button>
      ) : (
        /* Default compact list row (unchanged behaviour). */
        <button
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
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
          <Icons.chevronDown
            className={`size-4 text-cream-faint shrink-0 mt-1 transition-transform ${open ? "rotate-180" : ""}`}
          />
        </button>
      )}

      {open ? (
        <div className="border-t border-line p-4 space-y-4">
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
            <p className="text-[11px] text-success">✓ Преминава прегледа по стандарта.</p>
          )}

          {editable ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-[11px]">
                <Field label="Уеб адрес" value={post.slug} />
                {post.cloudcart_post_id ? (
                  <Field label="Статия в CloudCart" value={`№${post.cloudcart_post_id}`} />
                ) : null}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                    {metaTitle.length > 70
                      ? " — Google може да отреже по-дългото заглавие"
                      : ""}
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
              </div>

              <div>
                <label htmlFor={metaDescId} className={LABEL_CLS}>
                  SEO описание
                </label>
                <textarea
                  id={metaDescId}
                  value={metaDescription}
                  onChange={(e) => setMetaDescription(e.target.value)}
                  rows={2}
                  className={`${INPUT_CLS} resize-y`}
                />
                <p
                  className={`mt-1 text-[10px] ${metaDescription.length > 160 ? "text-warning" : "text-cream-faint"}`}
                >
                  {metaDescription.length}/160 знака
                  {metaDescription.length > 160
                    ? " — Google може да отреже по-дългото описание"
                    : ""}
                </p>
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

              {danniTokens.length > 0 ? (
                <div className="rounded-md border border-warning/40 bg-warning/5 p-3 space-y-3">
                  <p className="text-[11px] text-cream leading-relaxed">
                    Непопълнени данни в текста ({danniTokens.length}). Агентът не
                    измисля числа — попълни реалната стойност и тя влиза в
                    статията веднага.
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

              <div>
                <label htmlFor={bodyId} className={LABEL_CLS}>
                  HTML на статията
                </label>
                <textarea
                  id={bodyId}
                  value={bodyDraft}
                  onChange={(e) => setBodyDraft(e.target.value)}
                  rows={12}
                  spellCheck={false}
                  className="w-full rounded-md border border-line bg-surface/40 px-3 py-2 font-mono text-[11px] leading-relaxed text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60 resize-y"
                />
                <p className="mt-1 text-[10px] text-cream-faint">
                  Прегледът отдолу се обновява след „Запази“.
                </p>
              </div>

              <Button size="sm" onClick={saveEdits} disabled={!!busy}>
                {busy === "save" ? <Icons.loader className="animate-spin" /> : <Icons.check />}
                Запази
              </Button>
            </>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-[11px]">
              <Field label="Уеб адрес" value={post.slug} />
              <Field label="Категория" value={post.category ?? "—"} />
              <Field label="SEO заглавие" value={post.meta_title ?? "—"} />
              <Field label="Тагове" value={(post.tags ?? []).join(", ") || "—"} />
              <div className="sm:col-span-2">
                <Field label="SEO описание" value={post.meta_description ?? "—"} />
              </div>
              {post.cloudcart_post_id ? (
                <Field label="Статия в CloudCart" value={`№${post.cloudcart_post_id}`} />
              ) : null}
            </div>
          )}

          <iframe
            srcDoc={previewDoc(post.body_html)}
            sandbox=""
            title={`Преглед: ${post.title}`}
            className="w-full h-[480px] rounded-md border border-line bg-white"
          />

          {notice ? (
            <div
              role="status"
              className="rounded-md border border-brass/30 bg-brass/5 p-3 text-xs text-cream-muted"
            >
              {busy ? <Icons.loader className="inline size-3.5 mr-1.5 text-brass animate-spin" /> : null}
              {notice}
            </div>
          ) : null}
          {error ? (
            <div
              role="alert"
              className="rounded-md border border-danger/30 bg-danger/5 p-3 text-xs text-cream-muted"
            >
              <Icons.x className="inline size-3.5 mr-1.5 text-danger" />
              {error}
            </div>
          ) : null}

          <div className="flex items-center gap-2 flex-wrap">
            {post.status !== "published" ? (
              <>
                {!post.cover_image_url ? (
                  <Button variant="ghost" size="sm" onClick={generateHero} disabled={!!busy}>
                    {busy === "hero" ? <Icons.loader className="animate-spin" /> : <Icons.image />}
                    Заглавно изображение
                  </Button>
                ) : null}
                {post.status === "draft" ? (
                  <Button variant="ghost" size="sm" onClick={() => flipStatus("in_review")} disabled={!!busy}>
                    <Icons.eye /> За преглед
                  </Button>
                ) : (
                  <Button variant="ghost" size="sm" onClick={() => flipStatus("draft")} disabled={!!busy}>
                    <Icons.pen /> Обратно в чернова
                  </Button>
                )}
                <Button size="sm" onClick={openPublishDialog} disabled={!!busy}>
                  {busy === "publish" ? <Icons.loader className="animate-spin" /> : <Icons.upload />}
                  {publishLive ? "Публикувай в CloudCart" : "Тестово публикуване"}
                </Button>
                <Button variant="ghost" size="sm" onClick={discard} disabled={!!busy}>
                  <Icons.trash /> Изтрий
                </Button>
              </>
            ) : null}
            <Button variant="ghost" size="sm" onClick={copyHtml}>
              {copied ? <Icons.check /> : <Icons.copy />}
              {copied ? "Копирано" : "Копирай HTML"}
            </Button>
          </div>
        </div>
      ) : null}

      <Dialog.Root open={confirmOpen} onOpenChange={setConfirmOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-ink/80 backdrop-blur-sm" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-line-strong bg-ink-2 shadow-2xl overflow-hidden">
            <header className="flex items-center justify-between border-b border-line px-5 h-14">
              <Dialog.Title className="flex items-center gap-2 text-sm text-cream">
                <Icons.upload className="size-4 text-brass" />
                {publishLive ? "Публикуване в блога" : "Тестово публикуване"}
              </Dialog.Title>
              <Dialog.Close asChild>
                <button
                  aria-label="Затвори"
                  className="text-cream-faint hover:text-cream transition-colors cursor-pointer"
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
                    „{post.title}“ отива в блога на магазина като неактивна
                    статия — вижда се чак след ръчно активиране от CloudCart
                    администрацията.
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
                  onClick={publish}
                  disabled={warnings.length > 0 && !warningsReviewed}
                >
                  <Icons.upload />
                  {publishLive ? "Публикувай" : "Тестово публикуване"}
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
