/**
 * "Докъде сме стигнали" strip for the catalog screen: the four pipeline
 * stages with real counts plus an accessible progress bar for AI coverage.
 * Server-component-safe — pure markup, no hooks.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { Icons } from "@/components/ui/icons";

function Step({
  label,
  value,
  note,
  highlight,
}: {
  label: string;
  value: string;
  note?: string;
  highlight?: boolean;
}) {
  return (
    <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
      <span className="text-cream-muted">{label}</span>
      <span
        className={cn(
          "font-medium tabular-nums",
          highlight ? "text-brass" : "text-cream",
        )}
      >
        {value}
      </span>
      {note ? <span className="text-cream-faint">({note})</span> : null}
    </span>
  );
}

function StepArrow() {
  return <Icons.arrowRight aria-hidden className="size-3 shrink-0 text-cream-faint" />;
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

  return (
    <section
      aria-label="Докъде е стигнала работата по каталога"
      className="rounded-lg border border-line bg-surface/50 px-5 py-4 space-y-3"
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs">
        <Step label="Синхронизирани" value={num(total)} />
        <StepArrow />
        <Step label="AI описания" value={`${num(enriched)} (${pct}%)`} />
        <StepArrow />
        <Step
          label="Чакат преглед"
          value={num(pending)}
          highlight={pending > 0}
        />
        <StepArrow />
        <Step
          label="Качени"
          value={num(pushed)}
          note={pushedIsTraining ? "одобрени в тренировка" : undefined}
        />
      </div>
      <div
        role="progressbar"
        aria-label="Продукти с готово AI описание"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={enriched}
        aria-valuetext={`${num(enriched)} от ${num(total)} продукта (${pct}%)`}
        className="h-1.5 w-full overflow-hidden rounded-full border border-line/60 bg-ink-2"
      >
        <div
          className="h-full rounded-full bg-brass"
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="text-xs text-cream-faint">
        AI пише описанията, ти ги преглеждаш тук, и след одобрение те се качват
        в drinkbring.com.
      </p>
    </section>
  );
}
