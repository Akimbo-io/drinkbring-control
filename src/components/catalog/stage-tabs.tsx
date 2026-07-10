"use client";

/**
 * Interactive stage segmented control — the .seg from the 02 · Таблица mockup.
 *
 * Replaces the old read-only PipelineStrip top chips. Selecting a tab drives the
 * table on the server via a ?stage= search param (so the right dataset is
 * fetched), which is why each tab is a real <Link>, not a button: it keeps the
 * filter shareable/bookmarkable and lets the server pick getProducts vs
 * getPendingPushes per stage. Counts come from real loaders — never invented.
 */
import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/cn";

export type CatalogStage = "no-desc" | "approve" | "to-push";

export const STAGE_ORDER: CatalogStage[] = ["no-desc", "approve", "to-push"];

const STAGE_LABEL: Record<CatalogStage, string> = {
  "no-desc": "Чака описание",
  approve: "За одобрение",
  "to-push": "За качване",
};

function stageHref(stage: CatalogStage): string {
  // Selecting a stage resets paging; the default stage drops the param to keep
  // the canonical URL clean.
  return stage === "approve" ? "/catalog" : `/catalog?stage=${stage}`;
}

export function StageTabs({
  active,
  counts,
}: {
  active: CatalogStage;
  counts: Record<CatalogStage, number>;
}) {
  const num = (n: number) => n.toLocaleString("bg-BG");
  return (
    <div
      role="tablist"
      aria-label="Етап"
      className="inline-flex max-w-full gap-0.5 overflow-x-auto rounded-[10px] border border-line bg-surface p-[3px]"
    >
      {STAGE_ORDER.map((stage) => {
        const on = stage === active;
        return (
          <Link
            key={stage}
            role="tab"
            aria-selected={on}
            href={stageHref(stage)}
            scroll={false}
            className={cn(
              "inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-[7px] px-3 text-[13px] font-medium",
              "transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
              on
                ? "bg-cream text-white font-semibold"
                : "text-cream-muted hover:text-cream",
            )}
          >
            <span>{STAGE_LABEL[stage]}</span>
            <span
              className={cn(
                "rounded-full px-1.5 py-px font-mono text-[11px] font-semibold tabular-nums",
                on
                  ? "bg-white/16 text-white"
                  : "bg-surface-3 text-cream-faint",
              )}
            >
              {num(counts[stage])}
            </span>
          </Link>
        );
      })}
    </div>
  );
}
