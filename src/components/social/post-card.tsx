"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { cn } from "@/lib/cn";

export type Channel = "Instagram" | "Facebook" | "TikTok" | "YouTube";
export type PostStatus = "drafted" | "approved" | "scheduled" | "published";

const channelMeta: Record<
  Channel,
  { icon: keyof typeof Icons; label: string }
> = {
  Instagram: { icon: "image", label: "Instagram" },
  Facebook: { icon: "users", label: "Facebook" },
  TikTok: { icon: "playCircle", label: "TikTok" },
  YouTube: { icon: "playCircle", label: "YouTube" },
};

const statusMeta: Record<
  PostStatus,
  { tone: "brass" | "success" | "info" | "neutral"; label: string }
> = {
  drafted: { tone: "brass", label: "Чернова" },
  approved: { tone: "success", label: "Одобрен" },
  scheduled: { tone: "info", label: "Планиран" },
  published: { tone: "neutral", label: "Публикуван" },
};

export type PostCardData = {
  id: string;
  when: string;
  channel: Channel;
  status: PostStatus;
  title: string;
  body: string;
  metric?: string;
  creativeUrl?: string;
  creativeAlt?: string;
};

export function PostCard({ post }: { post: PostCardData }) {
  const ChannelIcon = Icons[channelMeta[post.channel].icon];
  const status = statusMeta[post.status];

  const [creativeUrl, setCreativeUrl] = React.useState<string | undefined>(post.creativeUrl);
  const [generating, setGenerating] = React.useState(false);
  const [revealed, setRevealed] = React.useState(Boolean(post.creativeUrl));
  const [error, setError] = React.useState<string | null>(null);
  const [publishing, setPublishing] = React.useState(false);
  const [publishNote, setPublishNote] = React.useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const hasCreative = Boolean(creativeUrl);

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
        setPublishNote({ ok: false, text: json.error ?? `Грешка (HTTP ${res.status})` });
        return;
      }
      if (json.dry_run) {
        setPublishNote({
          ok: true,
          text: `Симулация — би отишло в ${json.plan?.buffer_channel ?? "Buffer"} (${json.plan?.when ?? "опашка"}). Публикуването е изключено (SOCIAL_PUBLISH_ENABLED).`,
        });
      } else {
        setPublishNote({
          ok: true,
          text: `Предадено към Buffer (#${json.buffer_post_id})${json.plan?.warning ? ` — ${json.plan.warning}` : ""}.`,
        });
        window.location.reload();
      }
    } catch (e) {
      setPublishNote({ ok: false, text: (e as Error).message });
    } finally {
      setPublishing(false);
    }
  }

  async function triggerGenerate() {
    if (generating) return;
    setGenerating(true);
    setError(null);
    setRevealed(false);
    try {
      const res = await fetch("/api/social/generate-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ post_id: post.id }),
      });
      const json = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !json.url) {
        setError(json.error ?? `Грешка (HTTP ${res.status})`);
        return;
      }
      setCreativeUrl(json.url);
      setRevealed(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGenerating(false);
    }
  }

  return (
    <article className="overflow-hidden rounded-md border border-line bg-surface hover:border-line-strong transition-colors">
      <div className="relative aspect-[16/9] bg-ink-2 overflow-hidden border-b border-line">
        {hasCreative ? (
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
                <p className="text-[11px] text-danger max-w-[15rem]">{error}</p>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      <div className="p-4">
        <header className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-cream-faint">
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
        <h3 className="display text-lg text-cream mt-2 leading-snug">
          {post.title}
        </h3>
        <p className="text-sm text-cream-muted mt-1.5 leading-relaxed">
          {post.body}
        </p>
        <footer className="flex items-center gap-2 mt-3">
          {post.status === "drafted" ? (
            <Button size="sm" disabled={generating || publishing} onClick={triggerPublish}>
              {publishing ? (
                <>
                  <Icons.loader className="animate-spin" /> Публикува се
                </>
              ) : (
                <>
                  <Icons.send /> Одобри и публикувай
                </>
              )}
            </Button>
          ) : null}
          {hasCreative ? (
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
      <div className="relative z-10 text-center space-y-3 px-6">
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
          <span>kie.ai · gpt-image</span>
          <span className="text-cream-faint/40">·</span>
          <span>~1 мин</span>
        </div>
      </div>
    </div>
  );
}
