"use client";

/** The piles on the review screen („Нови“, „Вече в магазина, с промяна“, ...): titles, tabs, counters. */
import Link from "next/link";
import { cn } from "@/lib/cn";
import { Icons } from "@/components/ui/icons";
import { Tr, Td } from "@/components/ui/table";
import type { RowGroup } from "@/lib/sheet-review-store";

/* ---------------------------------------------------------------------------
   Grouping (layout „Б") — rows are shown in piles by what to do with them,
   the most actionable on top, so Frina's already-in-shop changes never drown
   among hundreds of new products.
--------------------------------------------------------------------------- */
export const GROUP_ORDER: RowGroup[] = ["changed", "ready", "new", "possible", "duplicate", "existing", "created"];

export const GROUP_META: Record<
  RowGroup,
  { title: string; hint?: string; dot: string }
> = {
  changed: {
    title: "Вече в магазина, с промяна",
    hint: "цена или наличност се различава от файла",
    dot: "bg-warning",
  },
  ready: {
    title: "Готови за одобрение",
    hint: "описанието и снимките са готови",
    dot: "bg-success",
  },
  new: { title: "Нови продукти", hint: "още ги няма в магазина", dot: "bg-brass" },
  possible: {
    title: "Възможен дубликат",
    hint: "прилича на продукт от магазина, провери преди да създадеш",
    dot: "bg-warning/60",
  },
  duplicate: {
    title: "Дубликати",
    hint: "вече ги има в магазина, под друго име или без Код. Не ги създавай",
    dot: "bg-cream-muted",
  },
  existing: {
    title: "Вече в магазина, без промяна",
    hint: "вече са качени, не ги създавай наново",
    dot: "bg-cream-faint",
  },
  created: { title: "Създадени", dot: "bg-success" },
};

/** A full-width heading row that introduces a group inside the ledger. */
export function SectionHeaderRow({
  group,
  count,
  colSpan,
}: {
  group: RowGroup;
  count: number;
  colSpan: number;
}) {
  const m = GROUP_META[group];
  return (
    <Tr className="hover:bg-transparent">
      <Td colSpan={colSpan} className="bg-surface-2/60 py-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-1">
          <span className={cn("size-2 shrink-0 rounded-full", m.dot)} />
          <span className="text-[13px] font-semibold text-cream">{m.title}</span>
          <span className="tabular-nums text-[12px] text-cream-faint">· {count}</span>
          {m.hint ? (
            <span className="text-[11px] text-cream-faint">({m.hint})</span>
          ) : null}
          {group === "changed" ? (
            // The day-fresh comparison of these rows with the live shop.
            <Link
              href="/catalog/queue?tab=za-redakcia"
              className="ml-auto inline-flex min-h-9 items-center gap-1 rounded-md px-1.5 text-[12px] font-medium text-brass underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
            >
              Виж в „За редакция“ <Icons.chevronRight className="size-3.5" />
            </Link>
          ) : null}
        </div>
      </Td>
    </Tr>
  );
}

/** One switchable pill in the group filter bar. Real button (keyboard + SR),
 *  ≥44px hit height, active state carried by border+background+weight, not the
 *  dot colour alone. */
export function GroupTab({
  label,
  count,
  dot,
  active,
  onClick,
}: {
  label: string;
  count: number;
  /** Tailwind bg-* class for the group's colour dot; omitted on „Всички". */
  dot?: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3 text-[12.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
        active
          ? "border-brass/50 bg-brass/10 font-semibold text-cream"
          : "border-line bg-surface text-cream-muted hover:border-cream-faint hover:bg-surface-2 hover:text-cream",
      )}
    >
      {dot ? <span className={cn("size-2 shrink-0 rounded-full", dot)} /> : null}
      <span className="whitespace-nowrap">{label}</span>
      <span className="tabular-nums text-[11px] text-cream-faint">{count}</span>
    </button>
  );
}

/* ---------------------------------------------------------------------------
   Sub-components
--------------------------------------------------------------------------- */
export function Stat({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: number;
  tone?: "default" | "success" | "brass" | "danger" | "muted" | "warning";
}) {
  const color =
    tone === "success" ? "text-success" : tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : tone === "brass" ? "text-brass" : tone === "muted" ? "text-cream-faint" : "text-cream";
  return (
    <span className="flex items-baseline gap-1.5">
      <span className={cn("display text-xl font-medium tabular-nums", color)}>{value}</span>
      <span className="text-[11px] uppercase tracking-[0.12em] text-cream-faint">{label}</span>
    </span>
  );
}
