"use client";

/**
 * "Публикувай видео" — compose a social post FROM a video.
 *
 * Lets the operator (1) browse every generated/uploaded video, (2) upload a new
 * one (straight to Storage via a signed URL, so big files don't hit the
 * serverless body cap), and (3) create a draft post for it (caption + channel +
 * optional schedule). The draft lands in the queue and publishes through the
 * existing approval gate — nothing goes out from here.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { useDialogA11y } from "@/components/ui/use-dialog-a11y";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { cn } from "@/lib/cn";

const CHANNELS = [
  { value: "instagram", label: "Instagram" },
  { value: "facebook", label: "Facebook" },
  { value: "tiktok", label: "TikTok" },
  { value: "youtube", label: "YouTube" },
] as const;

type LibVideo = {
  id: string;
  name: string;
  video_url: string | null;
  poster_url: string | null;
  duration_sec: number | null;
  created_at: string;
  uploaded: boolean;
};

function humanizeError(raw: string | null | undefined): string {
  const msg = (raw ?? "").trim();
  if (/[А-Яа-я]/.test(msg)) return msg;
  if (msg.includes("SUPABASE_SERVICE_ROLE_KEY")) {
    return "Системата още не е настроена докрай. Свържи се с Anchor Media.";
  }
  if (msg.includes("caption too long")) {
    return "Текстът е твърде дълъг — съкрати го и опитай пак.";
  }
  if (msg.includes("scheduled_at is in the past")) {
    return "Избраният час вече е минал — избери бъдещ.";
  }
  return "Нещо се обърка. Провери връзката и опитай пак.";
}

export function VideoPostButton() {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Icons.playCircle /> Публикувай видео
      </Button>
      {open ? <VideoComposeModal onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function VideoComposeModal({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [videos, setVideos] = React.useState<LibVideo[] | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [channel, setChannel] = React.useState<string>("instagram");
  const [caption, setCaption] = React.useState("");
  const [scheduledAt, setScheduledAt] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const titleId = React.useId();
  const { panelRef, panelProps } = useDialogA11y({ onClose, titleId });

  const loadVideos = React.useCallback(async () => {
    try {
      const res = await fetch("/api/social/videos");
      const data = (await res.json()) as { videos?: LibVideo[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setVideos((data.videos ?? []).filter((v) => v.video_url));
    } catch (e) {
      setLoadError(humanizeError((e as Error).message));
      setVideos([]);
    }
  }, []);

  React.useEffect(() => {
    // One-time library load when the modal opens (async fetch → setState).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadVideos();
  }, [loadVideos]);

  const selected = videos?.find((v) => v.id === selectedId) ?? null;

  async function handleUpload(file: File) {
    if (uploading) return;
    setUploading(true);
    setUploadError(null);
    try {
      // 1. mint a signed upload URL
      const r1 = await fetch("/api/social/videos/upload-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filename: file.name }),
      });
      const d1 = (await r1.json()) as {
        jobId?: string;
        path?: string;
        token?: string;
        publicUrl?: string;
        error?: string;
      };
      if (!r1.ok || !d1.token || !d1.path || !d1.jobId || !d1.publicUrl) {
        throw new Error(d1.error ?? "не успяхме да подготвим качването");
      }
      // 2. PUT the file straight to Storage (bypasses the function body cap)
      const sb = getSupabaseBrowserClient();
      const { error: upErr } = await sb.storage
        .from("studio")
        .uploadToSignedUrl(d1.path, d1.token, file, {
          contentType: file.type || "video/mp4",
        });
      if (upErr) throw new Error(upErr.message);
      // 3. register it so it shows in the library
      const r3 = await fetch("/api/social/videos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: d1.jobId, name: file.name, videoUrl: d1.publicUrl }),
      });
      const d3 = (await r3.json()) as { ok?: boolean; error?: string };
      if (!r3.ok || !d3.ok) {
        // Registration failed after the file already landed in Storage — remove
        // the orphan so a retry doesn't leave dangling objects behind.
        await sb.storage.from("studio").remove([d1.path]).catch(() => {});
        throw new Error(d3.error ?? "регистрацията не успя");
      }
      // 4. refresh + auto-select the new clip
      await loadVideos();
      setSelectedId(d1.jobId);
    } catch (e) {
      setUploadError(humanizeError((e as Error).message));
    } finally {
      setUploading(false);
    }
  }

  async function submit() {
    if (busy || !selected?.video_url || !caption.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/social/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channel,
          caption: caption.trim(),
          scheduled_at: scheduledAt ? new Date(scheduledAt).toISOString() : null,
          asset_url: selected.video_url,
          studio_job: selected.id,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      router.refresh();
      onClose();
    } catch (e) {
      setError(humanizeError((e as Error).message));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        {...panelProps}
        className="relative w-full max-w-2xl max-h-[90vh] flex flex-col rounded-xl border border-line-strong bg-ink-2 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-line px-5 h-14 shrink-0">
          <div className="flex items-center gap-2">
            <Icons.playCircle className="size-4 text-brass" />
            <h2 id={titleId} className="text-sm font-normal text-cream">
              Публикувай видео
            </h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Затвори"
            className="text-cream-faint hover:text-cream transition-colors cursor-pointer"
          >
            <Icons.x className="size-5" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* 1. Video library */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[11px] uppercase tracking-wider text-cream-faint">
                Избери видео
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
              >
                {uploading ? <Icons.loader className="animate-spin" /> : <Icons.upload />}
                {uploading ? "Качва се…" : "Качи видео"}
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept="video/mp4,video/quicktime,video/webm,video/x-m4v"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleUpload(f);
                  e.target.value = "";
                }}
              />
            </div>

            {uploadError ? (
              <p role="alert" className="mb-2 text-[11px] text-danger">
                {uploadError}
              </p>
            ) : null}

            {videos === null ? (
              <div className="flex items-center gap-2 py-8 justify-center text-xs text-cream-faint">
                <Icons.loader className="size-4 animate-spin text-brass" /> Зареждане…
              </div>
            ) : videos.length === 0 ? (
              <div className="rounded-md border border-dashed border-line bg-surface/40 p-6 text-center text-xs text-cream-faint">
                {loadError
                  ? "Списъкът с видеа не се зареди."
                  : "Още няма видеа. Генерирай във Видео студио или качи файл горе."}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {videos.map((v) => (
                  <VideoTile
                    key={v.id}
                    video={v}
                    selected={v.id === selectedId}
                    onSelect={() => setSelectedId(v.id)}
                  />
                ))}
              </div>
            )}
          </div>

          {/* 2. Channel */}
          <div>
            <span className="text-[11px] uppercase tracking-wider text-cream-faint block mb-2">
              Канал
            </span>
            <div className="flex flex-wrap gap-2" role="group">
              {CHANNELS.map((c) => (
                <button
                  key={c.value}
                  onClick={() => setChannel(c.value)}
                  aria-pressed={channel === c.value}
                  className={cn(
                    "rounded-md border px-3 py-1.5 text-xs transition-colors cursor-pointer",
                    channel === c.value
                      ? "border-brass/60 bg-brass/10 text-brass"
                      : "border-line bg-surface/40 text-cream-muted hover:border-line-strong",
                  )}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <p className="text-[10.5px] text-cream-faint mt-1.5">
              Постът отива само в канал, който е свързан в Buffer.
            </p>
          </div>

          {/* 3. Caption */}
          <div>
            <label className="text-[11px] uppercase tracking-wider text-cream-faint block mb-2">
              Текст на поста
            </label>
            <textarea
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder={"Първият ред става заглавие.\nОстаналото е текстът на поста…"}
              className="w-full h-28 rounded-md border border-line bg-surface/40 p-3 text-xs text-cream leading-relaxed focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60 resize-vertical"
            />
            <div className="text-[10px] text-cream-faint mt-1 mono-num">
              {caption.length} симв.
            </div>
          </div>

          {/* 4. Schedule */}
          <div>
            <label className="text-[11px] uppercase tracking-wider text-cream-faint block mb-2">
              Кога (по избор · празно = следващ слот в опашката)
            </label>
            <input
              type="datetime-local"
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              className="rounded-md border border-line bg-surface/40 px-3 py-2 text-xs text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60 [color-scheme:dark]"
            />
          </div>

          {error ? (
            <div
              role="alert"
              className="rounded-md border border-danger/30 bg-danger/5 p-3 text-xs text-cream-muted"
            >
              <Icons.x className="inline size-3.5 mr-1.5 text-danger" />
              {error}
            </div>
          ) : null}
        </div>

        <footer className="border-t border-line px-5 py-3 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className="text-[10.5px] text-cream-faint">
            Създава чернова · публикуването минава през „Одобри“.
          </span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              Откажи
            </Button>
            <Button size="sm" onClick={submit} disabled={busy || !selected || !caption.trim()}>
              {busy ? <Icons.loader className="animate-spin" /> : <Icons.pen />}
              Създай чернова
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
}

function VideoTile({
  video,
  selected,
  onSelect,
}: {
  video: LibVideo;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "group relative aspect-[9/16] overflow-hidden rounded-md border bg-ink text-left transition-colors",
        selected ? "border-brass ring-2 ring-brass/50" : "border-line hover:border-line-strong",
      )}
    >
      {video.poster_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={video.poster_url} alt={video.name} className="size-full object-cover" />
      ) : video.video_url ? (
        <video src={video.video_url} muted preload="metadata" className="size-full object-cover" />
      ) : (
        <div className="grid size-full place-items-center">
          <Icons.playCircle className="size-6 text-cream-faint" />
        </div>
      )}

      {selected ? (
        <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-brass text-ink">
          <Icons.check className="size-3.5" />
        </span>
      ) : null}

      {video.uploaded ? (
        <span className="absolute top-1.5 left-1.5 rounded-full bg-ink/80 backdrop-blur px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-cream">
          качено
        </span>
      ) : null}

      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink/90 to-transparent px-2 py-1.5 text-[10px] leading-tight text-cream line-clamp-2">
        {video.name}
        {video.duration_sec ? ` · ${Math.round(video.duration_sec)}с` : ""}
      </span>
    </button>
  );
}
