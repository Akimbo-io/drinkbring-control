"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { ModeBanner } from "@/components/ui/mode-badge";
import { useDialogA11y } from "@/components/ui/use-dialog-a11y";
import { useJob } from "@/hooks/use-job";
import { cn } from "@/lib/cn";
import { InstagramIcon, FacebookIcon, TikTokIcon } from "@/components/ui/brand-icons";

/** Same rule the publish route uses to decide video vs image from the asset URL. */
const VIDEO_EXT = /\.(mp4|mov|m4v|webm)(\?|$)/i;

export type Channel = "Instagram" | "Facebook" | "TikTok";
export type PostStatus =
  | "drafted"
  | "approved"
  | "scheduled"
  | "published"
  | "failed";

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
  approved: { tone: "success", label: "Одобрен" },
  scheduled: { tone: "info", label: "Насрочен" },
  published: { tone: "neutral", label: "Публикуван" },
  failed: { tone: "danger", label: "Неуспешен" },
};

export type PostCardData = {
  id: string;
  when: string;
  channel: Channel;
  status: PostStatus;
  title: string;
  body: string;
  /** Untruncated post text — shown in the approval preview. */
  fullText?: string;
  /** Stored failure reason (plain Bulgarian) for status "failed". */
  failureNote?: string;
  metric?: string;
  creativeUrl?: string;
  creativeAlt?: string;
};

/**
 * Plain-Bulgarian translation of technical errors coming back from the APIs.
 * Known config errors get a friendly explanation; already-Bulgarian server
 * messages pass through; an empty message falls back to `fallback`.
 */
function humanizeError(
  raw: string | null | undefined,
  fallback: string,
): string {
  const msg = (raw ?? "").trim();
  if (msg.includes("BUFFER_API_KEY")) {
    return "Каналите за публикуване още не са свързани. Свържи се с Anchor Media.";
  }
  if (msg.includes("KIE_API_KEY")) {
    return "Генерирането на изображения още не е настроено.";
  }
  if (msg.includes("SUPABASE_SERVICE_ROLE_KEY")) {
    return "Системата още не е настроена докрай. Свържи се с Anchor Media.";
  }
  return msg || fallback;
}

export function PostCard({
  post,
  live,
}: {
  post: PostCardData;
  live: boolean;
}) {
  const router = useRouter();
  const ChannelIcon = channelMeta[post.channel].icon;
  const status = statusMeta[post.status];

  const [creativeUrl, setCreativeUrl] = React.useState<string | undefined>(post.creativeUrl);
  const [generating, setGenerating] = React.useState(false);
  const [revealed, setRevealed] = React.useState(Boolean(post.creativeUrl));
  const [error, setError] = React.useState<string | null>(null);
  // Image generation runs as a background job: we mint an id, POST it, and watch
  // the job row via useJob so the result survives navigating away (the global
  // tray keeps it visible). The POST response only surfaces immediate rejection.
  const [activeJobId, setActiveJobId] = React.useState<string | null>(null);
  const [publishing, setPublishing] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [publishNote, setPublishNote] = React.useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const hasCreative = Boolean(creativeUrl);
  const isVideo = creativeUrl ? VIDEO_EXT.test(creativeUrl) : false;

  // Apply the generated image when the background job finishes. The result is the
  // JSON the route passed to finishJob: { asset_url }. We refresh so any
  // server-rendered copy of this post picks up the new asset too. The work
  // survives navigating away; the sidebar cards keep it visible meanwhile.
  useJob(activeJobId, {
    onReady: (result) => {
      const url = (result as { asset_url?: string } | null)?.asset_url;
      if (url) {
        setCreativeUrl(url);
        setRevealed(true);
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

  // Called only from the confirmation dialog — never directly from the card.
  async function triggerPublish() {
    if (publishing || generating) return;
    setPublishing(true);
    setPublishNote(null);
    try {
      const res = await fetch("/api/social/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ post_id: Number(post.id), confirmed: true }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        dry_run?: boolean;
        reason?: string;
        buffer_post_id?: string;
        error?: string;
        plan?: { buffer_channel?: string; when?: string; warning?: string | null };
      };
      if (!res.ok || !json.ok) {
        setPublishNote({
          ok: false,
          text: humanizeError(json.error, "Публикуването не успя. Опитай пак."),
        });
        return;
      }
      if (json.dry_run) {
        setPublishNote({
          ok: true,
          text: `Симулация — би отишло в ${json.plan?.buffer_channel ?? "канала"} (${json.plan?.when ?? "опашка"}). Тренировъчен режим: публикуването на живо е изключено. Нищо не е изпратено.`,
        });
      } else {
        setPublishNote({
          ok: true,
          text: `Предадено за публикуване (№ ${json.buffer_post_id})${json.plan?.warning ? ` — ${json.plan.warning}` : ""}.`,
        });
        window.location.reload();
      }
    } catch {
      setPublishNote({
        ok: false,
        text: "Публикуването не успя. Провери интернет връзката и опитай пак.",
      });
    } finally {
      setPublishing(false);
    }
  }

  async function confirmPublish() {
    await triggerPublish();
    setConfirmOpen(false);
  }

  async function triggerGenerate() {
    if (generating) return;
    setGenerating(true);
    setError(null);
    setRevealed(false);
    const jobId = crypto.randomUUID();
    try {
      const res = await fetch("/api/social/generate-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ post_id: post.id, job_id: jobId }),
      });
      const json = (await res.json()) as { url?: string; error?: string };
      if (!res.ok) {
        setError(
          humanizeError(json.error, "Генерирането не успя. Опитай пак."),
        );
        setGenerating(false);
        return;
      }
      // Success arrives via the job row, not this response: keep the spinner
      // running and let the useJob effect apply the image when it is ready (so
      // it survives navigating away). The global tray also tracks the job.
      setActiveJobId(jobId);
    } catch {
      setError("Генерирането не успя. Провери интернет връзката и опитай пак.");
      setGenerating(false);
    }
  }

  return (
    <>
      <article className="overflow-hidden rounded-md border border-line bg-surface hover:border-line-strong transition-colors">
        <div className="relative aspect-[16/9] bg-ink-2 overflow-hidden border-b border-line">
          {hasCreative ? (
            isVideo ? (
              <>
                <video
                  src={creativeUrl}
                  controls
                  playsInline
                  preload="metadata"
                  className="absolute inset-0 size-full object-contain bg-black"
                />
                <div className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-ink/80 backdrop-blur px-2 py-0.5 text-[10px] uppercase tracking-wider text-cream">
                  <Icons.playCircle className="size-3 text-brass" />
                  Видео
                </div>
              </>
            ) : (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={creativeUrl}
                  alt={post.creativeAlt ?? ""}
                  className={cn(
                    "absolute inset-0 size-full object-cover transition-opacity duration-500",
                    revealed ? "opacity-100" : "opacity-0",
                  )}
                />
                {revealed && !generating ? (
                  <div className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-ink/80 backdrop-blur px-2 py-0.5 text-[10px] uppercase tracking-wider text-cream">
                    <Icons.sparkles className="size-3 text-brass" />
                    AI генерирано
                  </div>
                ) : null}
              </>
            )
          ) : null}

          {generating ? <GeneratingOverlay /> : null}

          {!hasCreative && !generating ? (
            <div className="absolute inset-0 grid place-items-center">
              <div className="text-center space-y-2 px-4">
                <Icons.image className="size-5 text-cream-faint mx-auto" />
                <p className="text-xs text-cream-faint">Без визуал</p>
                <Button size="sm" variant="secondary" onClick={triggerGenerate}>
                  <Icons.wand /> Генерирай
                </Button>
                {error ? (
                  <p role="alert" className="text-[11px] text-danger max-w-[15rem]">
                    {error}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        <div className="p-4">
          <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0 text-[11px] uppercase tracking-wider text-cream-faint">
              <ChannelIcon className="size-3.5" />
              <span>{post.channel}</span>
              <span>·</span>
              <span>{post.when}</span>
              {post.metric ? (
                <>
                  <span>·</span>
                  <span className="text-brass">{post.metric}</span>
                </>
              ) : null}
            </div>
            <Badge tone={status.tone}>{status.label}</Badge>
          </header>
          <h3 className="display text-lg text-cream mt-2 leading-snug break-words">
            {post.title}
          </h3>
          <p className="text-sm text-cream-muted mt-1.5 leading-relaxed break-words">
            {post.body}
          </p>
          {post.status === "failed" ? (
            <div className="mt-3 rounded-md border border-danger/30 bg-danger/5 p-2.5 text-[11px] text-cream-muted">
              <Icons.x className="inline size-3 mr-1 text-danger" />
              {post.failureNote ?? "Публикуването не успя. Прегледай поста и опитай пак."}
            </div>
          ) : null}
          <footer className="flex flex-wrap items-center gap-2 mt-3">
            {post.status === "drafted" ? (
              <Button
                size="sm"
                disabled={generating || publishing}
                onClick={() => setConfirmOpen(true)}
              >
                {publishing ? (
                  <>
                    <Icons.loader className="animate-spin" /> Публикува се
                  </>
                ) : (
                  <>
                    <Icons.eye /> Преглед и одобрение
                  </>
                )}
              </Button>
            ) : null}
            {post.status === "failed" ? (
              <Button
                size="sm"
                disabled={generating || publishing}
                onClick={() => setConfirmOpen(true)}
              >
                {publishing ? (
                  <>
                    <Icons.loader className="animate-spin" /> Публикува се
                  </>
                ) : (
                  <>
                    <Icons.refresh /> Опитай пак
                  </>
                )}
              </Button>
            ) : null}
            {hasCreative && !isVideo ? (
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto"
                onClick={triggerGenerate}
                disabled={generating}
              >
                {generating ? (
                  <>
                    <Icons.loader className="animate-spin" /> Генерира се
                  </>
                ) : (
                  <>
                    <Icons.refresh /> Регенерирай
                  </>
                )}
              </Button>
            ) : null}
          </footer>
          {publishNote ? (
            <div
              role="status"
              className={cn(
                "mt-3 rounded-md border p-2.5 text-[11px]",
                publishNote.ok
                  ? "border-success/30 bg-success/5 text-cream-muted"
                  : "border-danger/30 bg-danger/5 text-cream-muted",
              )}
            >
              {publishNote.ok ? (
                <Icons.check className="inline size-3 mr-1 text-success" />
              ) : (
                <Icons.x className="inline size-3 mr-1 text-danger" />
              )}
              {publishNote.text}
            </div>
          ) : null}
        </div>
      </article>

      {confirmOpen ? (
        <PublishConfirmModal
          post={post}
          live={live}
          creativeUrl={creativeUrl}
          busy={publishing}
          onConfirm={confirmPublish}
          onClose={() => {
            if (!publishing) setConfirmOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

/**
 * Step 2 of the approval flow: shows exactly what will go out (channel, time,
 * visual, full text) under a training/live banner. Only its confirm button
 * sends `confirmed: true` to the API.
 */
function PublishConfirmModal({
  post,
  live,
  creativeUrl,
  busy,
  onConfirm,
  onClose,
}: {
  post: PostCardData;
  live: boolean;
  creativeUrl?: string;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const titleId = React.useId();
  // onClose is already guarded by the card (no close mid-publish), so Escape
  // and focus handling stay active the whole time the dialog is open.
  const { panelRef, panelProps } = useDialogA11y({ onClose, titleId });

  const ChannelIcon = channelMeta[post.channel].icon;
  const isVideo = creativeUrl ? VIDEO_EXT.test(creativeUrl) : false;
  const fullText =
    post.fullText ?? [post.title, post.body].filter(Boolean).join("\n");

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        {...panelProps}
        className="relative w-full max-w-lg max-h-[90vh] flex flex-col rounded-xl border border-line-strong bg-ink-2 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-line px-5 h-14 shrink-0">
          <div className="flex items-center gap-2">
            <Icons.send className="size-4 text-brass" />
            <h2 id={titleId} className="text-sm font-normal text-cream">
              Преглед преди публикуване
            </h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Затвори"
            className="p-2.5 -m-2.5 text-cream-faint hover:text-cream transition-colors cursor-pointer"
          >
            <Icons.x className="size-5" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <ModeBanner live={live} />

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
                className="w-full aspect-[16/9] object-contain bg-black rounded-md border border-line"
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={creativeUrl}
                alt={post.creativeAlt ?? ""}
                className="w-full aspect-[16/9] object-cover rounded-md border border-line"
              />
            )
          ) : (
            <div className="rounded-md border border-dashed border-line bg-surface/40 p-3 text-xs text-cream-faint">
              Без визуал, постът ще излезе само с текст.
            </div>
          )}

          <div>
            <span className="text-[11px] uppercase tracking-wider text-cream-faint block mb-2">
              Пълен текст
            </span>
            <div className="rounded-md border border-line bg-surface/40 p-3 max-h-48 overflow-y-auto text-xs text-cream-muted leading-relaxed whitespace-pre-wrap break-words">
              {fullText || "·"}
            </div>
          </div>
        </div>

        <footer className="border-t border-line px-5 py-3 flex items-center justify-end gap-2 shrink-0">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
            Откажи
          </Button>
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
        </footer>
      </div>
    </div>
  );
}

function GeneratingOverlay() {
  return (
    <div className="absolute inset-0 grid place-items-center">
      {/* Diagonal shimmer */}
      <div
        aria-hidden
        className="absolute inset-0 bg-gradient-to-r from-ink-2 via-surface-2 to-ink-2 bg-[length:200%_100%]"
        style={{ animation: "shimmer 1.6s ease-in-out infinite" }}
      />
      <div role="status" className="relative z-10 text-center space-y-3 px-6">
        <div className="inline-flex items-center gap-2 rounded-full bg-surface/80 backdrop-blur border border-line px-3 py-1.5">
          <Icons.sparkles className="size-3.5 text-brass animate-pulse" />
          <span className="text-[11px] uppercase tracking-[0.16em] text-cream-muted">
            Генерира визуал
          </span>
        </div>
        <div className="mx-auto h-1 w-48 rounded-full bg-ink-2 overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-brass/30 via-brass to-brass/30 bg-[length:200%_100%]"
            style={{ animation: "shimmer 1.6s linear infinite" }}
          />
        </div>
        <div className="text-[10px] uppercase tracking-wider text-cream-faint flex items-center justify-center gap-1.5">
          <span className="size-1 rounded-full bg-cream-faint animate-pulse" />
          <span>~1 мин</span>
        </div>
      </div>
    </div>
  );
}
