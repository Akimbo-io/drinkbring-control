"use client";

/**
 * Active background-job cards for the left sidebar (sits above the credits
 * badge). Replaces the old floating corner tray: each in-flight generation
 * shows a compact card with what it's doing now and a cancel control; finished
 * jobs flash ✅/❌ briefly and can be dismissed. A completion toast fires too.
 *
 * The truth lives in the background_jobs row (polled via useActiveJobs), so the
 * cards reflect work started anywhere and survive navigation + reloads.
 */
import * as React from "react";
import { toast } from "sonner";
import { Icons } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { useActiveJobs } from "@/hooks/use-job";
import type { BackgroundJob } from "@/lib/jobs";

type IconComp = (typeof Icons)[keyof typeof Icons];

/** Icon per job kind (the human line itself comes from the job row's label). */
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

export function ActiveJobsPanel() {
  const { jobs, refresh } = useActiveJobs();
  const [dismissed, setDismissed] = React.useState<Set<string>>(new Set());
  const toastedRef = React.useRef<Set<string>>(new Set());
  const seededRef = React.useRef(false);

  // Toast on terminal status. Seed "already seen" on first load so pre-existing
  // finished jobs (still inside the 60s window) don't toast on mount.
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
    <div className="space-y-1.5">
      <div className="px-1 text-[10px] uppercase tracking-[0.18em] text-cream-faint">
        Активни задачи
      </div>
      {visible.map((job) => {
        const Icon = iconFor(job.kind);
        const running = job.status === "running" || job.status === "queued";
        // Video lives in studio_jobs with its own cancel (the studio modal); the
        // job cancel endpoint only governs background_jobs, so here its x hides.
        const cancellable = running && job.kind !== "studio.video";
        const caption = job.status === "ready" ? captionOf(job) : null;
        return (
          <div
            key={job.id}
            className={cn(
              "rounded-md border bg-surface-2 p-2.5",
              job.status === "failed" ? "border-danger/40" : "border-line",
            )}
          >
            <div className="flex items-start gap-2">
              <span className="mt-0.5 shrink-0">
                {running ? (
                  <Icons.loader className="size-3.5 animate-spin text-brass" />
                ) : job.status === "ready" ? (
                  <Icons.check className="size-3.5 text-success" />
                ) : (
                  <Icons.x className="size-3.5 text-danger" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <Icon className="size-3 shrink-0 text-cream-faint" />
                  <span className="truncate text-[11px] leading-tight text-cream">
                    {job.label ?? "Задача"}
                  </span>
                </div>
                {running && job.progress ? (
                  <div className="mt-0.5 text-[10px] text-cream-faint mono-num">
                    {job.progress}
                  </div>
                ) : null}
                {job.status === "failed" && job.error_message ? (
                  <div className="mt-0.5 text-[10px] leading-snug text-danger">
                    {job.error_message}
                  </div>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => (cancellable ? void cancel(job.id) : dismiss(job.id))}
                aria-label={cancellable ? "Спри задачата" : "Скрий"}
                className="grid size-9 shrink-0 place-items-center -m-[11px] text-cream-faint hover:text-cream cursor-pointer"
              >
                <Icons.x className="size-3.5" />
              </button>
            </div>
            {caption ? (
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(caption);
                  toast.success("Текстът е копиран");
                }}
                className="-mt-0.5 -mb-2 -mx-1.5 inline-flex items-center gap-1 px-1.5 py-2 text-[10px] text-brass underline hover:text-cream cursor-pointer"
              >
                <Icons.copy className="size-3" /> Копирай текста
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
