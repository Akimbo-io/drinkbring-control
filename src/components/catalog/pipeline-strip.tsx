/**
 * "Докъде сме стигнали" strip for the catalog screen: the four pipeline
 * stages with real counts, shown as a segmented stage row, plus an accessible
 * progress bar for AI coverage. Server-component-safe — pure markup, no hooks.
 */
import * as React from "react";
import { cn } from "@/lib/cn";

function Stage({
  label,
  value,
  highlight,
  note,
}: {
  label: string;
  value: string;
  highlight?: boolean;
  note?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs",
        highlight
          ? "border-brass/30 bg-brass/10"
          : "border-line bg-surface-2/50",
      )}
    >
      <span className={highlight ? "text-brass" : "text-cream-muted"}>
        {label}
      </span>
      <span
        className={cn(
          "rounded-full px-1.5 py-px font-mono text-[11px] font-semibold tabular-nums",
          highlight
            ? "bg-brass/15 text-brass"
            : "bg-surface-3 text-cream-faint",
        )}
      >
        {value}
      </span>
      {note ? (
        <span className="text-[10px] text-cream-faint">{note}</span>
      ) : null}
    </span>
  );
}

export function PipelineStrip({
  total,
  enriched,
  pending,
  pushed,
  pushedIsTraining,
}: {
  /** Products synced from the shop (description-status total). */
  total: number;
  /** Products that already have an AI description. */
  enriched: number;
  /** Products waiting for human review before push. */
  pending: number;
  /** Successful pushes — live, or training approvals when nothing is live yet. */
  pushed: number;
  /** True when `pushed` counts training approvals, not live pushes. */
  pushedIsTraining: boolean;
}) {
  const pct = total > 0 ? Math.round((enriched / total) * 100) : 0;
  const num = (n: number) => n.toLocaleString("bg-BG");
  const awaitingDesc = Math.max(0, total - enriched);

  return (
    <section
      aria-label="Докъде е стигнала работата по каталога"
      className="rounded-lg border border-line bg-surface/50 px-5 py-4 space-y-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Stage label="Всички" value={num(total)} />
        <Stage label="Чака описание" value={num(awaitingDesc)} />
        <Stage label="За одобрение" value={num(pending)} highlight={pending > 0} />
        <Stage
          label="За качване"
          value={num(pushed)}
          note={pushedIsTraining ? "в тренировка" : undefined}
        />
      </div>
      <div className="flex items-center gap-3">
        <div
          role="progressbar"
          aria-label="Продукти с готово AI описание"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={enriched}
          aria-valuetext={`${num(enriched)} от ${num(total)} продукта (${pct}%)`}
          className="h-1.5 flex-1 overflow-hidden rounded-full border border-line/60 bg-ink-2"
        >
          <div
            className="h-full rounded-full bg-brass"
            style={{ width: `${pct}%` }}
          />
        </div>
        <span className="whitespace-nowrap text-[11px] tabular-nums text-cream-faint">
          {num(enriched)} с AI описание · {pct}%
        </span>
      </div>
    </section>
  );
}
