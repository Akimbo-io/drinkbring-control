"use client";

/**
 * Публикации — the /social work list, full page width under the composer.
 *
 * It replaces the old „Опашка" sidebar box, which crammed wide 16:9 cards into a
 * 320px-tall third of a column: you could see about one post, drafts sat mixed
 * in with published history, and nothing could be removed. Here the same rows
 * are split by what they need from you —
 *
 *   За одобрение  draft + failed   — the only ones that need an action
 *   Насрочени     scheduled        — already handed to Buffer / Instagram, read-only
 *   Публикувани   published        — history, read-only
 *
 * — and each row says where it came from. That last part matters: Студио's
 * „Публикация" renders an image and inserts ONE DRAFT PER SELECTED CHANNEL
 * (see /api/social/generate-post), so stills appear here without anyone posting
 * them. Those rows carry an „от Студио" chip and can be deleted; anything Buffer
 * already holds (scheduled/published) cannot — see /api/social/posts/[id].
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { EmptyState } from "@/components/ui/empty";
import { ModeBanner } from "@/components/ui/mode-badge";
import { useDialogA11y } from "@/components/ui/use-dialog-a11y";
import { useJob } from "@/hooks/use-job";
import { cn } from "@/lib/cn";
import { InstagramIcon, FacebookIcon, TikTokIcon } from "@/components/ui/brand-icons";

/** Same rule the publish route uses to decide video vs image from the asset URL. */
const VIDEO_EXT = /\.(mp4|mov|m4v|webm)(\?|$)/i;

export type Channel = "Instagram" | "Facebook" | "TikTok";
export type PostStatus = "drafted" | "scheduled" | "published" | "failed";
/** Why this row exists: „studio" = auto-created by a Студио render, not by hand. */
export type PostOrigin = "studio" | "manual";

const channelMeta: Record<
  Channel,
  { icon: React.ComponentType<{ className?: string }>; label: string }
> = {
  Instagram: { icon: InstagramIcon, label: "Instagram" },
  Facebook: { icon: FacebookIcon, label: "Facebook" },
  TikTok: { icon: TikTokIcon, label: "TikTok" },
};

const statusMeta: Record<
  PostStatus,
  { tone: "brass" | "success" | "info" | "neutral" | "danger"; label: string }
> = {
  drafted: { tone: "brass", label: "Чернова" },
  scheduled: { tone: "info", label: "Насрочен" },
  published: { tone: "neutral", label: "Публикуван" },
  failed: { tone: "danger", label: "Неуспешен" },
};

export type QueuePost = {
  id: string;
  when: string;
  channel: Channel;
  status: PostStatus;
  title: string;
  body: string;
  /** Untruncated post text — shown in the preview. */
  fullText?: string;
  /** Stored failure reason (plain Bulgarian) for status "failed". */
  failureNote?: string;
  creativeUrl?: string;
  creativeAlt?: string;
  origin: PostOrigin;
};

type TabId = "todo" | "scheduled" | "done";

const TABS: { id: TabId; label: string; statuses: PostStatus[] }[] = [
  { id: "todo", label: "За одобрение", statuses: ["drafted", "failed"] },
  { id: "scheduled", label: "Насрочени", statuses: ["scheduled"] },
  { id: "done", label: "Публикувани", statuses: ["published"] },
];

/**
 * Plain-Bulgarian translation of technical errors coming back from the APIs.
 * Known config errors get a friendly explanation; already-Bulgarian server
 * messages pass through; an empty message falls back to `fallback`.
 */
function humanizeError(raw: string | null | undefined, fallback: string): string {
  const msg = (raw ?? "").trim();
  if (msg.includes("BUFFER_API_KEY")) {
    return "Каналите за публикуване още не са свързани. Свържи се с човека, който поддържа таблото.";
  }
  if (msg.includes("KIE_API_KEY")) {
    return "Генерирането на изображения още не е настроено.";
  }
  if (msg.includes("SUPABASE_SERVICE_ROLE_KEY")) {
    return "Системата още не е настроена докрай. Свържи се с човека, който поддържа таблото.";
  }
  return msg || fallback;
}

/* ── the section ────────────────────────────────────────────────────────── */

export function SocialQueue({ posts, live }: { posts: QueuePost[]; live: boolean }) {
  const [tab, setTab] = React.useState<TabId>("todo");

  const buckets = React.useMemo(() => {
    const out = {
      todo: [] as QueuePost[],
      scheduled: [] as QueuePost[],
      done: [] as QueuePost[],
    };
    for (const p of posts) {
      const hit = TABS.find((t) => t.statuses.includes(p.status));
      if (hit) out[hit.id].push(p);
    }
    return out;
  }, [posts]);

  const shown = buckets[tab];
  const autoCount = buckets.todo.filter((p) => p.origin === "studio").length;

  return (
    <section className="rounded-xl border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="display text-base font-medium text-cream">Публикации</h2>
          <p className="mt-0.5 text-[11px] text-cream-faint">
            Всичко създадено тук и в Студио, подредено по това какво чака от теб.
          </p>
        </div>
        <div
          role="tablist"
          aria-label="Състояние"
          className="inline-flex max-w-full gap-0.5 overflow-x-auto rounded-[10px] border border-line bg-ink p-[3px]"
        >
          {TABS.map((t) => {
            const on = t.id === tab;
            const count = buckets[t.id].length;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setTab(t.id)}
                className={cn(
                  "inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-[7px] px-3 text-[13px] font-medium",
                  "transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
                  on ? "bg-cream font-semibold text-white" : "text-cream-muted hover:text-cream",
                )}
              >
                <span>{t.label}</span>
                <span
                  className={cn(
                    "rounded-full px-1.5 py-px font-mono text-[11px] font-semibold tabular-nums",
                    on ? "bg-white/16 text-white" : "bg-surface-3 text-cream-faint",
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* The answer to „why did these appear on their own?" — shown only when
          Студио really did put drafts here. */}
      {tab === "todo" && autoCount > 0 ? (
        <p className="mt-3 flex items-start gap-2 rounded-lg border border-line bg-ink p-2.5 text-[11px] leading-relaxed text-cream-muted">
          <Icons.info className="mt-px size-3.5 shrink-0 text-brass" />
          <span>
            <b className="font-semibold text-cream">{autoCount}</b>{" "}
            {autoCount === 1 ? "чернова идва" : "чернови идват"} от Студио — всяка снимка там
            създава по една за всеки избран канал. Изтрий тези, които не ти трябват.
          </span>
        </p>
      ) : null}

      <div className="mt-3">
        {shown.length === 0 ? (
          <EmptyState
            icon={tab === "todo" ? Icons.inbox : tab === "scheduled" ? Icons.clock : Icons.check}
            title={
              tab === "todo"
                ? "Нищо не чака одобрение"
                : tab === "scheduled"
                  ? "Няма насрочени публикации"
                  : "Още нищо не е публикувано"
            }
            description={
              tab === "todo"
                ? "Създай публикация горе или генерирай снимка в Студио."
                : tab === "scheduled"
                  ? "Одобрените публикации чакат тук до часа си."
                  : "Публикуваното се записва тук като история."
            }
          />
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
            {shown.map((post) => (
              <QueueRow key={post.id} post={post} live={live} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/* ── one row ────────────────────────────────────────────────────────────── */

function QueueRow({ post, live }: { post: QueuePost; live: boolean }) {
  const router = useRouter();
  const ChannelIcon = channelMeta[post.channel].icon;
  const status = statusMeta[post.status];

  const [creativeUrl, setCreativeUrl] = React.useState<string | undefined>(post.creativeUrl);
  const [generating, setGenerating] = React.useState(false);
  const [publishing, setPublishing] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<{ ok: boolean; text: string } | null>(null);
  // Image generation runs as a background job: we mint an id, POST it, and watch
  // the job row via useJob so the result survives navigating away.
  const [activeJobId, setActiveJobId] = React.useState<string | null>(null);

  const isVideo = creativeUrl ? VIDEO_EXT.test(creativeUrl) : false;
  const actionable = post.status === "drafted" || post.status === "failed";
  const busy = publishing || generating || deleting;

  useJob(activeJobId, {
    onReady: (result) => {
      const url = (result as { asset_url?: string } | null)?.asset_url;
      if (url) {
        setCreativeUrl(url);
        router.refresh();
      }
      setGenerating(false);
      setActiveJobId(null);
    },
    onError: () => {
      setError("Генерирането не успя. Опитай пак.");
      setGenerating(false);
      setActiveJobId(null);
    },
  });

  // Called only from the confirmation dialog — never directly from the row.
  async function triggerPublish() {
    if (busy) return;
    setPublishing(true);
    setNote(null);
    try {
      const res = await fetch("/api/social/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ post_id: Number(post.id), confirmed: true }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        dry_run?: boolean;
        buffer_post_id?: string;
        error?: string;
        plan?: { buffer_channel?: string; when?: string; warning?: string | null };
      };
      if (!res.ok || !json.ok) {
        setNote({
          ok: false,
          text: humanizeError(json.error, "Публикуването не успя. Опитай пак."),
        });
        return;
      }
      if (json.dry_run) {
        setNote({
          ok: true,
          text: `Симулация — би отишло в ${json.plan?.buffer_channel ?? "канала"} (${json.plan?.when ?? "опашка"}). Тренировъчен режим: нищо не е изпратено.`,
        });
      } else {
        setNote({
          ok: true,
          text: `Предадено за публикуване (№ ${json.buffer_post_id})${json.plan?.warning ? ` — ${json.plan.warning}` : ""}.`,
        });
        window.location.reload();
      }
    } catch {
      setNote({
        ok: false,
        text: "Публикуването не успя. Провери интернет връзката и опитай пак.",
      });
    } finally {
      setPublishing(false);
    }
  }

  async function remove() {
    if (busy) return;
    setDeleting(true);
    setNote(null);
    try {
      const res = await fetch(`/api/social/posts/${post.id}`, { method: "DELETE" });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setNote({
          ok: false,
          text: humanizeError(json.error, "Изтриването не успя. Опитай пак."),
        });
        setConfirmDelete(false);
        return;
      }
      router.refresh(); // the row disappears with the refreshed server data
    } catch {
      setNote({ ok: false, text: "Изтриването не успя. Провери връзката и опитай пак." });
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  }

  async function triggerGenerate() {
    if (busy) return;
    setGenerating(true);
    setError(null);
    const jobId = crypto.randomUUID();
    try {
      const res = await fetch("/api/social/generate-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ post_id: post.id, job_id: jobId }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(humanizeError(json.error, "Генерирането не успя. Опитай пак."));
        setGenerating(false);
        return;
      }
      // Success arrives via the job row, not this response.
      setActiveJobId(jobId);
    } catch {
      setError("Генерирането не успя. Провери интернет връзката и опитай пак.");
      setGenerating(false);
    }
  }

  return (
    <li className="bg-surface transition-colors hover:bg-surface-2">
      <div className="flex flex-wrap items-start gap-3 p-3 sm:flex-nowrap sm:gap-4">
        {/* The thumb doubles as the preview trigger, so the row itself stays a
            plain container (never a button nested inside a button). */}
        <button
          type="button"
          onClick={() => setPreviewOpen(true)}
          aria-label={`Преглед на публикацията за ${post.channel}`}
          className="group relative size-16 shrink-0 overflow-hidden rounded-lg border border-line bg-ink cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
        >
          {creativeUrl ? (
            isVideo ? (
              <video src={creativeUrl} muted preload="metadata" className="size-full object-cover" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={creativeUrl}
                alt={post.creativeAlt ?? ""}
                className="size-full object-cover"
              />
            )
          ) : (
            <span className="grid size-full place-items-center text-cream-faint">
              <Icons.image className="size-4" />
            </span>
          )}
          {generating ? (
            <span className="absolute inset-0 grid place-items-center bg-ink/70">
              <Icons.loader className="size-4 animate-spin text-brass" />
            </span>
          ) : (
            <span className="absolute inset-0 grid place-items-center bg-ink/60 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              <Icons.eye className="size-4 text-cream" />
            </span>
          )}
          {isVideo && !generating ? (
            <span className="absolute bottom-0.5 right-0.5 grid size-4 place-items-center rounded-full bg-ink/80 text-cream backdrop-blur">
              <Icons.playCircle className="size-3" />
            </span>
          ) : null}
        </button>

        {/* Identity */}
        <div className="min-w-0 flex-1 basis-40">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] uppercase tracking-wider text-cream-faint">
            <ChannelIcon className="size-3.5" />
            <span>{post.channel}</span>
            {post.origin === "studio" ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-brass/25 bg-brass/[0.07] px-1.5 py-px text-[9.5px] font-semibold normal-case tracking-normal text-brass">
                <Icons.sparkles className="size-2.5" />
                от Студио
              </span>
            ) : null}
          </div>
          <p className="mt-1 truncate text-sm font-medium text-cream">{post.title}</p>
          <p className="mt-0.5 font-mono text-[10.5px] tabular-nums text-cream-faint">{post.when}</p>
        </div>

        {/* Status + actions */}
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Badge tone={status.tone}>{status.label}</Badge>

          {confirmDelete ? (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-danger/30 bg-danger/5 px-2 py-1">
              <span className="text-[11px] text-cream-muted">Изтриване?</span>
              {/* „Да"/„Не" alone are useless out of context to a screen reader
                  (and ambiguous to any name-based query), hence the labels. */}
              <button
                type="button"
                onClick={remove}
                disabled={deleting}
                aria-label="Потвърди изтриването"
                className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-danger hover:bg-danger/10 disabled:opacity-50 cursor-pointer"
              >
                {deleting ? "…" : "Да"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                disabled={deleting}
                aria-label="Откажи изтриването"
                className="rounded px-1.5 py-0.5 text-[11px] text-cream-muted hover:bg-surface-3 cursor-pointer"
              >
                Не
              </button>
            </span>
          ) : (
            <>
              {!creativeUrl && actionable ? (
                <Button size="sm" variant="ghost" onClick={triggerGenerate} disabled={busy}>
                  {generating ? <Icons.loader className="animate-spin" /> : <Icons.wand />}
                  {generating ? "Генерира се" : "Генерирай визуал"}
                </Button>
              ) : null}

              <Button
                size="sm"
                variant={actionable ? "primary" : "ghost"}
                onClick={() => setPreviewOpen(true)}
                disabled={busy}
              >
                {publishing ? (
                  <>
                    <Icons.loader className="animate-spin" /> Публикува се
                  </>
                ) : post.status === "failed" ? (
                  <>
                    <Icons.refresh /> Опитай пак
                  </>
                ) : actionable ? (
                  <>
                    <Icons.eye /> Преглед и одобрение
                  </>
                ) : (
                  <>
                    <Icons.eye /> Виж
                  </>
                )}
              </Button>

              {actionable ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  disabled={busy}
                  aria-label="Изтрий публикацията"
                  title="Изтрий"
                  className="grid size-9 shrink-0 place-items-center rounded-lg border border-line text-cream-faint transition-colors hover:border-danger/40 hover:text-danger disabled:opacity-50 cursor-pointer"
                >
                  <Icons.trash className="size-4" />
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>

      {post.status === "failed" && post.failureNote ? (
        <p className="mx-3 mb-3 rounded-md border border-danger/30 bg-danger/5 p-2 text-[11px] text-cream-muted">
          <Icons.x className="mr-1 inline size-3 text-danger" />
          {post.failureNote}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mx-3 mb-3 text-[11px] text-danger">
          {error}
        </p>
      ) : null}
      {note ? (
        <p
          role="status"
          className={cn(
            "mx-3 mb-3 rounded-md border p-2 text-[11px] text-cream-muted",
            note.ok ? "border-success/30 bg-success/5" : "border-danger/30 bg-danger/5",
          )}
        >
          {note.ok ? (
            <Icons.check className="mr-1 inline size-3 text-success" />
          ) : (
            <Icons.x className="mr-1 inline size-3 text-danger" />
          )}
          {note.text}
        </p>
      ) : null}

      {previewOpen ? (
        <PostPreviewModal
          post={post}
          live={live}
          creativeUrl={creativeUrl}
          busy={publishing}
          // Only draft/failed can be pushed; scheduled already belongs to Buffer / Instagram.
          onConfirm={
            actionable
              ? async () => {
                  await triggerPublish();
                  setPreviewOpen(false);
                }
              : undefined
          }
          onClose={() => {
            if (!publishing) setPreviewOpen(false);
          }}
        />
      ) : null}
    </li>
  );
}

/* ── preview / approval dialog ──────────────────────────────────────────── */

/**
 * Shows exactly what will go out (channel, time, visual, full text) under a
 * training/live banner. Only its confirm button sends `confirmed: true` to the
 * API. Without `onConfirm` it is a read-only preview (scheduled / published).
 */
function PostPreviewModal({
  post,
  live,
  creativeUrl,
  busy,
  onConfirm,
  onClose,
}: {
  post: QueuePost;
  live: boolean;
  creativeUrl?: string;
  busy: boolean;
  onConfirm?: () => void;
  onClose: () => void;
}) {
  const titleId = React.useId();
  // onClose is already guarded by the row (no close mid-publish), so Escape
  // and focus handling stay active the whole time the dialog is open.
  const { panelRef, panelProps } = useDialogA11y({ onClose, titleId });

  const ChannelIcon = channelMeta[post.channel].icon;
  const isVideo = creativeUrl ? VIDEO_EXT.test(creativeUrl) : false;
  const fullText = post.fullText ?? [post.title, post.body].filter(Boolean).join("\n");

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        {...panelProps}
        className="relative flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-line-strong bg-ink-2 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-line px-5">
          <div className="flex items-center gap-2">
            <Icons.send className="size-4 text-brass" />
            <h2 id={titleId} className="text-sm font-normal text-cream">
              {onConfirm ? "Преглед преди публикуване" : "Преглед на публикацията"}
            </h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Затвори"
            className="-m-2.5 p-2.5 text-cream-faint transition-colors hover:text-cream cursor-pointer"
          >
            <Icons.x className="size-5" />
          </button>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {onConfirm ? <ModeBanner live={live} /> : null}

          <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-cream-faint">
            <ChannelIcon className="size-3.5" />
            <span>{channelMeta[post.channel].label}</span>
            <span>·</span>
            <span>{post.when}</span>
          </div>

          {creativeUrl ? (
            isVideo ? (
              <video
                src={creativeUrl}
                controls
                playsInline
                preload="metadata"
                className="max-h-[46vh] w-full rounded-md border border-line bg-black object-contain"
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={creativeUrl}
                alt={post.creativeAlt ?? ""}
                className="max-h-[46vh] w-full rounded-md border border-line object-contain"
              />
            )
          ) : (
            <div className="rounded-md border border-dashed border-line bg-surface/40 p-3 text-xs text-cream-faint">
              Без визуал, постът ще излезе само с текст.
            </div>
          )}

          <div>
            <span className="mb-2 block text-[11px] uppercase tracking-wider text-cream-faint">
              Пълен текст
            </span>
            <div className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-line bg-surface/40 p-3 text-xs leading-relaxed text-cream-muted">
              {fullText || "·"}
            </div>
          </div>
        </div>

        <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-5 py-3">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
            {onConfirm ? "Откажи" : "Затвори"}
          </Button>
          {onConfirm ? (
            <Button size="sm" onClick={onConfirm} disabled={busy}>
              {busy ? (
                <Icons.loader className="animate-spin" />
              ) : live ? (
                <Icons.send />
              ) : (
                <Icons.shield />
              )}
              {live ? "Одобри и публикувай" : "Одобри (тренировка)"}
            </Button>
          ) : null}
        </footer>
      </div>
    </div>
  );
}
