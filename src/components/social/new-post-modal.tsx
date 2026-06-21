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
import { useDialogA11y } from "@/components/ui/use-dialog-a11y";

const CHANNELS = [
  { value: "facebook", label: "Facebook", icon: Icons.users },
  { value: "instagram", label: "Instagram", icon: Icons.image },
  { value: "tiktok", label: "TikTok", icon: Icons.playCircle },
  { value: "youtube", label: "YouTube", icon: Icons.playCircle },
] as const;

/** Caption length budget, mirrored from the publish pipeline. */
const CAPTION_MAX = 2200;

/**
 * Bulgarian-only errors (same idiom as post-card): already-Bulgarian server
 * messages pass through, known causes get a friendly explanation, anything
 * else (raw English dev strings, network failures) falls back to a generic.
 */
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
  return "Черновата не се записа. Провери интернет връзката и опитай пак.";
}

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

  const titleId = React.useId();
  const channelLabelId = React.useId();
  const captionId = React.useId();
  const scheduleId = React.useId();
  const { panelRef, panelProps } = useDialogA11y({ onClose, titleId });

  // Derived purely from existing state — drives the live phone preview.
  const cap = caption.trim();
  const split = cap.indexOf("\n");
  const previewTitle = (split > 0 ? cap.slice(0, split) : cap).trim();
  const previewBody = split > 0 ? cap.slice(split + 1).trim() : "";
  const activeChannel =
    CHANNELS.find((c) => c.value === channel) ?? CHANNELS[0];
  const whenLabel = scheduledAt
    ? new Date(scheduledAt).toLocaleString("bg-BG", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "следващ слот в опашката";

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
      setError(humanizeError((e as Error).message));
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
        ref={panelRef}
        {...panelProps}
        className="relative w-full max-w-3xl max-h-[90vh] flex flex-col rounded-xl border border-line-strong bg-ink-2 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-line px-5 h-14 shrink-0">
          <div className="flex items-center gap-2">
            <Icons.sparkles className="size-4 text-brass" />
            <h2 id={titleId} className="display text-base font-medium text-cream">
              Нова публикация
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

        {/* Two-pane composer: writing surface (left) · live preview (right) */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
          {/* LEFT · writing surface */}
          <div className="p-5 space-y-5 lg:border-r lg:border-line">
            <p className="text-xs text-cream-muted leading-relaxed">
              Текстът и каналът отдясно се обновяват в прегледа, докато пишеш.
            </p>

            <div>
              <span
                id={channelLabelId}
                className="text-[11px] uppercase tracking-[0.12em] text-cream-faint block mb-2"
              >
                Канали
              </span>
              <div className="flex flex-wrap gap-2" role="group" aria-labelledby={channelLabelId}>
                {CHANNELS.map((c) => {
                  const on = channel === c.value;
                  const Glyph = c.icon;
                  return (
                    <button
                      key={c.value}
                      onClick={() => setChannel(c.value)}
                      aria-pressed={on}
                      className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        on
                          ? "border-brass/60 bg-brass/10 text-brass"
                          : "border-line bg-surface/40 text-cream-muted hover:border-line-strong hover:text-cream"
                      }`}
                    >
                      <Glyph className="size-3.5" />
                      {c.label}
                      {on ? <Icons.check className="size-3" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label
                htmlFor={captionId}
                className="text-[11px] uppercase tracking-[0.12em] text-cream-faint block mb-2"
              >
                Текст на публикацията
              </label>
              <textarea
                id={captionId}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                rows={8}
                placeholder={"Първият ред става заглавие.\nОстаналото е текстът на поста…"}
                className="w-full min-h-44 rounded-lg border border-line-strong bg-surface/40 p-3.5 text-sm text-cream leading-relaxed focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60 resize-vertical"
              />
              <div className="mt-1.5 flex items-center justify-between gap-3">
                <span className="text-[11px] text-cream-faint">
                  Първият ред става заглавие.
                </span>
                <span className="text-[11px] font-mono tabular-nums text-cream-faint">
                  {caption.length} / {CAPTION_MAX.toLocaleString("bg-BG")}
                </span>
              </div>
            </div>

            <div>
              <label
                htmlFor={scheduleId}
                className="text-[11px] uppercase tracking-[0.12em] text-cream-faint block mb-2"
              >
                По график (по избор · празно = следващ слот)
              </label>
              <input
                id={scheduleId}
                type="datetime-local"
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
                className="rounded-lg border border-line-strong bg-surface/40 px-3 py-2 text-xs text-cream tabular-nums focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60 [color-scheme:dark]"
              />
            </div>

            <p className="text-[11px] text-cream-faint leading-relaxed">
              Черновата не публикува нищо. Визуалът се генерира от картата на
              поста, а публикуването минава през „Одобри“.
            </p>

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

          {/* RIGHT · live phone preview */}
          <aside
            className="bg-ink/40 p-5 flex flex-col items-center gap-3"
            aria-label="Жив преглед на публикацията"
          >
            <div className="inline-flex items-center gap-2 text-[11px] uppercase tracking-[0.12em] text-cream-faint">
              <activeChannel.icon className="size-3.5" />
              {activeChannel.label}
            </div>

            <div className="w-full max-w-[248px] overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-xl">
              {/* header bar */}
              <div className="flex items-center gap-2.5 border-b border-line px-3 py-2.5">
                <span className="grid size-7 place-items-center rounded-full bg-oxblood text-[13px] font-medium text-cream display">
                  D
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-cream">drinkbring</div>
                  <div className="text-[10px] font-mono text-cream-faint">
                    Sofia · спонсорирано
                  </div>
                </div>
              </div>

              {/* media / editorial card */}
              <div className="relative grid aspect-square place-items-center overflow-hidden bg-gradient-to-br from-surface-3 via-ink-2 to-ink px-5 text-center">
                <span
                  aria-hidden
                  className="absolute inset-0 bg-[radial-gradient(120%_80%_at_72%_16%,hsl(38_60%_45%/0.28),transparent_56%),radial-gradient(95%_72%_at_24%_94%,hsl(0_50%_35%/0.34),transparent_62%)]"
                />
                <div className="relative">
                  {previewTitle ? (
                    <>
                      <div className="text-[8.5px] font-mono uppercase tracking-[0.22em] text-gold">
                        DrinkBring
                      </div>
                      <div className="display mt-2 text-lg font-medium leading-snug text-cream">
                        {previewTitle}
                      </div>
                      <span
                        aria-hidden
                        className="mx-auto mt-3 block h-px w-8 bg-gradient-to-r from-transparent via-brass to-transparent"
                      />
                    </>
                  ) : (
                    <div className="flex flex-col items-center gap-2 text-cream-faint">
                      <Icons.image className="size-5" />
                      <span className="text-[11px]">Започни да пишеш…</span>
                    </div>
                  )}
                </div>
              </div>

              {/* action row */}
              <div
                aria-hidden
                className="flex items-center gap-4 px-3 pt-2.5 pb-1 text-cream-muted"
              >
                <Icons.star className="size-4" />
                <Icons.chat className="size-4" />
                <Icons.send className="size-4" />
              </div>

              {/* caption */}
              <div className="px-3 pb-3 pt-1">
                <p className="text-[11px] leading-relaxed text-cream-muted line-clamp-4">
                  <span className="font-semibold text-cream">drinkbring</span>{" "}
                  {previewBody || previewTitle || "Текстът на публикацията се появява тук."}
                </p>
                <p className="mt-1.5 text-[10px] font-mono uppercase tracking-[0.08em] text-cream-faint tabular-nums">
                  {whenLabel}
                </p>
              </div>
            </div>

            <p className="text-[11px] text-cream-faint text-center">
              Прегледът се обновява, докато пишеш.
            </p>
          </aside>
        </div>

        <footer className="border-t border-line px-5 py-3 flex flex-wrap items-center justify-end gap-2 shrink-0">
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
