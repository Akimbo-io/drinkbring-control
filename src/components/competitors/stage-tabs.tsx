"use client";

/**
 * Segmented stage filter for the price monitor (.seg in the mockup). Pure view
 * state: the active stage re-slices the rows ALREADY loaded for this page —
 * it never refetches. Counts are the real whole-set figures the server computed
 * (total / undercut / even / aboveStrict / outliers); "За проверка" links out
 * to the quarantine strip rather than filtering the comparison table, since
 * outliers are a separate dataset.
 *
 * a11y: role=tablist/tab + aria-selected, roving Left/Right/Home/End arrows,
 * 44px-tall hit targets, visible focus ring.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import type { CompetitorStage } from "@/lib/competitor-stage";

// Re-exported so existing imports (price-monitor) keep working while the type
// itself lives in @/lib/competitor-stage — the single source of truth shared
// with the server-side counts.
export type { CompetitorStage };

export type StageDef = {
  key: CompetitorStage;
  label: string;
  count: number;
};

const bg = (n: number) => n.toLocaleString("bg-BG");

export function StageTabs({
  stages,
  active,
  onChange,
  outliersCount,
  onOutliers,
  searching = false,
}: {
  stages: StageDef[];
  active: CompetitorStage;
  /** A product search is active (it spans every stage): no tab shows as
   *  selected, and clicking any tab leaves the search. */
  searching?: boolean;
  onChange: (s: CompetitorStage) => void;
  /** "За проверка" count — a jump button, not a table filter. */
  outliersCount: number;
  onOutliers: () => void;
}) {
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);

  // Roving focus across the real tabs (the outliers jump button is excluded —
  // it is an action, not a tab, so it lives outside the arrow-key cycle).
  const onKeyDown = (e: React.KeyboardEvent, index: number) => {
    const last = stages.length - 1;
    let next = index;
    if (e.key === "ArrowRight") next = index === last ? 0 : index + 1;
    else if (e.key === "ArrowLeft") next = index === 0 ? last : index - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = last;
    else return;
    e.preventDefault();
    onChange(stages[next].key);
    refs.current[next]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label="Етап"
      className="inline-flex flex-wrap items-center gap-0.5 rounded-[10px] border border-line bg-surface p-[3px]"
    >
      {stages.map((s, i) => {
        const on = !searching && s.key === active;
        // Keep exactly one tab in the Tab order even when none is selected.
        const tabbable = searching ? i === 0 : on;
        return (
          <button
            key={s.key}
            ref={(el) => {
              refs.current[i] = el;
            }}
            role="tab"
            type="button"
            aria-selected={on}
            tabIndex={tabbable ? 0 : -1}
            onClick={() => onChange(s.key)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              "inline-flex min-h-[44px] items-center gap-2 rounded-[7px] px-3.5 text-[13px] transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60",
              on
                ? "bg-cream font-semibold text-white"
                : "text-cream-muted hover:text-cream",
            )}
          >
            <span>{s.label}</span>
            <span
              className={cn(
                "rounded-full px-1.5 py-px font-mono text-[11px] tabular-nums",
                on
                  ? "bg-white/16 text-white"
                  : "bg-surface-3 text-cream-faint",
              )}
            >
              {bg(s.count)}
            </span>
          </button>
        );
      })}

      {/* "За проверка" is a jump to the quarantine strip below, not a tab over
          the same dataset — outliers come from a different query. */}
      <button
        type="button"
        onClick={onOutliers}
        disabled={outliersCount === 0}
        aria-label={`За проверка: ${bg(outliersCount)} цени, премини към списъка`}
        className={cn(
          "inline-flex min-h-[44px] items-center gap-2 rounded-[7px] px-3.5 text-[13px] transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60",
          "text-cream-muted hover:text-cream disabled:opacity-50 disabled:hover:text-cream-muted",
        )}
      >
        <span>За проверка</span>
        <span className="rounded-full bg-warning/15 px-1.5 py-px font-mono text-[11px] tabular-nums text-warning">
          {bg(outliersCount)}
        </span>
      </button>
    </div>
  );
}
