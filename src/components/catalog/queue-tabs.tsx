/**
 * Tabs of the „За одобрение“ screen: the saved batches (new products, duplicate
 * groups) and „За редакция“. Same segmented control as StageTabs on /catalog;
 * real links (?tab=) so a tab is shareable and old /catalog/reconcile links can
 * redirect straight to it.
 */
import Link from "next/link";
import { cn } from "@/lib/cn";

export type QueueTab = "batches" | "za-redakcia";

const TABS: { key: QueueTab; label: string; href: string }[] = [
  { key: "batches", label: "Партиди за одобрение", href: "/catalog/queue" },
  { key: "za-redakcia", label: "За редакция", href: "/catalog/queue?tab=za-redakcia" },
];

export function parseQueueTab(v: string | string[] | undefined): QueueTab {
  return v === "za-redakcia" ? "za-redakcia" : "batches";
}

export function QueueTabs({
  active,
  counts,
}: {
  active: QueueTab;
  /** null = unknown (e.g. never checked): no number shown. */
  counts: Record<QueueTab, number | null>;
}) {
  return (
    <div
      role="tablist"
      aria-label="Раздел"
      className="inline-flex max-w-full gap-0.5 overflow-x-auto rounded-[10px] border border-line bg-surface p-[3px]"
    >
      {TABS.map((t) => {
        const on = t.key === active;
        const n = counts[t.key];
        return (
          <Link
            key={t.key}
            role="tab"
            aria-selected={on}
            href={t.href}
            scroll={false}
            className={cn(
              "inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-[7px] px-3 text-[13px] font-medium",
              "transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
              on ? "bg-cream font-semibold text-white" : "text-cream-muted hover:text-cream",
            )}
          >
            <span>{t.label}</span>
            {n != null ? (
              <span
                className={cn(
                  "rounded-full px-1.5 py-px font-mono text-[11px] font-semibold tabular-nums",
                  on ? "bg-white/16 text-white" : "bg-surface-3 text-cream-faint",
                )}
              >
                {n.toLocaleString("bg-BG")}
              </span>
            ) : null}
          </Link>
        );
      })}
    </div>
  );
}
