"use client";

/**
 * "Нов пост" — creates a DRAFT social post (channel + caption + optional
 * schedule). Drafts publish nothing; the visual can then be AI-generated from
 * the post card, and the post goes live only through the approval flow.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";

const CHANNELS = [
  { value: "facebook", label: "Facebook" },
  { value: "instagram", label: "Instagram" },
  { value: "tiktok", label: "TikTok" },
  { value: "youtube", label: "YouTube" },
] as const;

export function NewPostButton() {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Icons.sparkles /> Нов пост
      </Button>
      {open ? <NewPostModal onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function NewPostModal({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [channel, setChannel] = React.useState<string>("facebook");
  const [caption, setCaption] = React.useState("");
  const [scheduledAt, setScheduledAt] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = async () => {
    if (busy || !caption.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/social/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channel,
          caption: caption.trim(),
          scheduled_at: scheduledAt
            ? new Date(scheduledAt).toISOString()
            : null,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      router.refresh();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-lg rounded-xl border border-line-strong bg-ink-2 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-line px-5 h-14">
          <div className="flex items-center gap-2">
            <Icons.sparkles className="size-4 text-brass" />
            <span className="text-sm text-cream">Нов пост (чернова)</span>
          </div>
          <button
            onClick={onClose}
            aria-label="Затвори"
            className="text-cream-faint hover:text-cream transition-colors cursor-pointer"
          >
            <Icons.x className="size-5" />
          </button>
        </header>

        <div className="p-5 space-y-4">
          <div>
            <label className="text-[11px] uppercase tracking-wider text-cream-faint block mb-2">
              Канал
            </label>
            <div className="flex gap-2">
              {CHANNELS.map((c) => (
                <button
                  key={c.value}
                  onClick={() => setChannel(c.value)}
                  className={`rounded-md border px-3 py-1.5 text-xs transition-colors cursor-pointer ${
                    channel === c.value
                      ? "border-brass/60 bg-brass/10 text-brass"
                      : "border-line bg-surface/40 text-cream-muted hover:border-line-strong"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-[11px] uppercase tracking-wider text-cream-faint block mb-2">
              Текст на поста
            </label>
            <textarea
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder={"Първият ред става заглавие.\nОстаналото е текстът на поста…"}
              className="w-full h-36 rounded-md border border-line bg-surface/40 p-3 text-xs text-cream leading-relaxed focus:border-brass focus:outline-none resize-vertical"
            />
            <div className="text-[10px] text-cream-faint mt-1 mono-num">
              {caption.length} симв.
            </div>
          </div>

          <div>
            <label className="text-[11px] uppercase tracking-wider text-cream-faint block mb-2">
              Кога (по избор — празно = следващ слот в опашката)
            </label>
            <input
              type="datetime-local"
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              className="rounded-md border border-line bg-surface/40 px-3 py-2 text-xs text-cream focus:border-brass focus:outline-none [color-scheme:dark]"
            />
          </div>

          <p className="text-[11px] text-cream-faint">
            Черновата не публикува нищо. Визуалът се генерира от картата на
            поста, а публикуването минава през „Одобри“.
          </p>

          {error ? (
            <div className="rounded-md border border-danger/30 bg-danger/5 p-3 text-xs text-cream-muted">
              <Icons.x className="inline size-3.5 mr-1.5 text-danger" />
              {error}
            </div>
          ) : null}
        </div>

        <footer className="border-t border-line px-5 py-3 flex items-center justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Откажи
          </Button>
          <Button size="sm" onClick={submit} disabled={busy || !caption.trim()}>
            {busy ? <Icons.loader className="animate-spin" /> : <Icons.pen />}
            Създай чернова
          </Button>
        </footer>
      </div>
    </div>
  );
}
