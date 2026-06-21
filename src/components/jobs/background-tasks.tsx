"use client";

/**
 * Global background-tasks tray.
 *
 * Mounted once in the dashboard shell, so it persists across navigation. Polls
 * the current user's active jobs and shows a running line per job (the
 * "Избирам тема…"-style indicator the operator likes), flips to ✅/❌ when done,
 * toasts on completion, and offers cancel (running) / dismiss (finished). The
 * truth lives in the background_jobs row, so generations survive clicking off
 * and reloads regardless of which page is open.
 */
import * as React from "react";
import { toast } from "sonner";
import { Icons } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { useActiveJobs } from "@/hooks/use-job";
import type { BackgroundJob } from "@/lib/jobs";

type IconComp = (typeof Icons)[keyof typeof Icons];

/** Icon per job kind (label text comes from the job row itself). */
const KIND_ICON: Record<string, IconComp> = {
  "social.image": Icons.image,
  "social.caption": Icons.sparkles,
  "catalog.enrich": Icons.sparkles,
  "catalog.refine": Icons.sparkles,
  digest: Icons.newspaper,
  "competitor.refresh": Icons.radar,
  "studio.video": Icons.film,
};

function iconFor(kind: string): IconComp {
  return KIND_ICON[kind] ?? Icons.sparkles;
}

function captionOf(job: BackgroundJob): string | null {
  if (job.kind !== "social.caption") return null;
  const r = job.result as { caption?: unknown } | null;
  return r && typeof r.caption === "string" ? r.caption : null;
}

export function BackgroundTasks() {
  const { jobs, refresh } = useActiveJobs();
  const [dismissed, setDismissed] = React.useState<Set<string>>(new Set());
  const toastedRef = React.useRef<Set<string>>(new Set());
  const seededRef = React.useRef(false);

  // Toast when a job reaches a terminal status. Seed the "already seen" set on
  // first load so pre-existing finished jobs (within the 60s window) don't toast.
  React.useEffect(() => {
    const terminal = jobs.filter(
      (j) => j.status === "ready" || j.status === "failed",
    );
    if (!seededRef.current) {
      terminal.forEach((j) => toastedRef.current.add(j.id));
      seededRef.current = true;
      return;
    }
    for (const j of terminal) {
      if (toastedRef.current.has(j.id)) continue;
      toastedRef.current.add(j.id);
      if (j.status === "ready") toast.success(`Готово · ${j.label ?? "задача"}`);
      else toast.error(`Грешка · ${j.label ?? "задача"}`);
    }
  }, [jobs]);

  const visible = jobs.filter(
    (j) => j.status !== "cancelled" && !dismissed.has(j.id),
  );
  if (visible.length === 0) return null;

  const dismiss = (id: string) =>
    setDismissed((prev) => new Set(prev).add(id));

  async function cancel(id: string) {
    dismiss(id);
    try {
      await fetch(`/api/jobs/${id}/cancel`, { method: "POST" });
    } catch {
      /* best-effort */
    }
    refresh();
  }

  return (
    <div className="fixed bottom-4 right-4 z-40 flex w-[320px] max-w-[calc(100vw-2rem)] flex-col gap-2">
      {visible.map((job) => {
        const Icon = iconFor(job.kind);
        const caption = job.status === "ready" ? captionOf(job) : null;
        const running = job.status === "running" || job.status === "queued";
        return (
          <div
            key={job.id}
            className={cn(
              "flex items-start gap-2.5 rounded-lg border bg-ink-2 p-3 shadow-lg",
              job.status === "failed" ? "border-danger/40" : "border-line-strong",
            )}
          >
            <span className="mt-0.5 shrink-0">
              {running ? (
                <Icons.loader className="size-4 animate-spin text-brass" />
              ) : job.status === "ready" ? (
                <Icons.check className="size-4 text-success" />
              ) : (
                <Icons.x className="size-4 text-danger" />
              )}
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-xs text-cream">
                <Icon className="size-3.5 shrink-0 text-cream-faint" />
                <span className="truncate">{job.label ?? "Задача"}</span>
              </div>
              {running && job.progress ? (
                <div className="mt-0.5 text-[10.5px] text-cream-faint mono-num">
                  {job.progress}
                </div>
              ) : null}
              {job.status === "failed" && job.error_message ? (
                <div className="mt-0.5 text-[10.5px] text-danger">
                  {job.error_message}
                </div>
              ) : null}
              {caption ? (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(caption);
                    toast.success("Текстът е копиран");
                  }}
                  className="mt-1 inline-flex items-center gap-1 text-[10.5px] text-brass underline hover:text-cream cursor-pointer"
                >
                  <Icons.copy className="size-3" /> Копирай текста
                </button>
              ) : null}
            </div>

            {running ? (
              <button
                type="button"
                onClick={() => void cancel(job.id)}
                aria-label="Спри задачата"
                className="shrink-0 text-cream-faint hover:text-cream cursor-pointer"
              >
                <Icons.x className="size-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => dismiss(job.id)}
                aria-label="Скрий"
                className="shrink-0 text-cream-faint hover:text-cream cursor-pointer"
              >
                <Icons.x className="size-4" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
