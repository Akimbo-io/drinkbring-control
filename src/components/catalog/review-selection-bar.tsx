"use client";

/**
 * Bulk-action bar for the sheet-review ledger („Нови продукти", „Възможен
 * дубликат"…). Same dark-ink-on-paper .selbar look as the /catalog
 * SelectionBar, so the two bulk patterns read as one.
 *
 * Every action here only changes the review rows on this screen (a flag in the
 * row JSON): nothing is deleted and nothing is sent to the shop. Each one has an
 * undo („Върни") in the toast the screen shows afterwards.
 */
import { Icons } from "@/components/ui/icons";
import { cn } from "@/lib/cn";

const BTN =
  "inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 text-center text-[12px] font-semibold leading-tight sm:gap-2 sm:px-3.5 sm:text-[13px] transition-colors disabled:cursor-default disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-cream)]";
const BTN_SOFT =
  "border border-[var(--color-ink)]/20 bg-[var(--color-ink)]/[0.06] hover:bg-[var(--color-ink)]/10";

export function ReviewSelectionBar({
  count,
  hiddenView,
  allSelected,
  selectableTotal,
  onSelectAll,
  onMarkDuplicate,
  onMarkNew,
  onHide,
  onRestore,
  onClear,
}: {
  count: number;
  /** True while the ledger shows the hidden rows: the only action is „Върни". */
  hiddenView: boolean;
  allSelected: boolean;
  /** Rows the current view lets you select, for the „Избери всички N" link. */
  selectableTotal: number;
  onSelectAll: () => void;
  onMarkDuplicate: () => void;
  onMarkNew: () => void;
  onHide: () => void;
  onRestore: () => void;
  onClear: () => void;
}) {
  const n = (v: number) => v.toLocaleString("bg-BG");
  return (
    <div
      role="region"
      aria-label="Действия върху избраните"
      className="sticky bottom-3 z-30 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-[var(--color-cream)] px-4 py-2.5 text-[var(--color-ink)] shadow-lg sm:px-[18px]"
    >
      <span className="text-sm font-semibold tabular-nums" aria-live="polite">
        <b className="text-brass">{n(count)}</b> избрани
      </span>

      {!allSelected && selectableTotal > count ? (
        <button
          type="button"
          onClick={onSelectAll}
          className="min-h-11 cursor-pointer rounded text-[12.5px] font-semibold text-brass underline underline-offset-2 hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
        >
          Избери всички {n(selectableTotal)}
        </button>
      ) : null}

      <span className="flex-1" />

      {/* Phone: actions get their own full-width row under the count; the
          close button stays top-right. Wider: everything on one line. */}
      <div
        className={cn(
          "order-last grid w-full gap-2 sm:order-none sm:flex sm:w-auto sm:items-center",
          hiddenView ? "grid-cols-1" : "grid-cols-3",
        )}
      >
        {hiddenView ? (
          <button type="button" onClick={onRestore} className={cn(BTN, "bg-brass text-white hover:opacity-90")}>
            <Icons.undo className="size-4" /> Върни избраните
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={onMarkDuplicate}
              className={cn(BTN, "bg-brass text-white hover:opacity-90")}
            >
              <Icons.copy className="size-4 shrink-0" /> Маркирай като дубликат
            </button>
            <button type="button" onClick={onMarkNew} className={cn(BTN, BTN_SOFT)}>
              <Icons.packagePlus className="size-4 shrink-0" /> Не е дубликат
            </button>
            <button type="button" onClick={onHide} className={cn(BTN, BTN_SOFT)}>
              <Icons.eyeOff className="size-4 shrink-0" /> Премахни избраните
            </button>
          </>
        )}
      </div>
      <button
        type="button"
        onClick={onClear}
        aria-label="Отмени избора"
        className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-lg text-[var(--color-ink)]/60 hover:text-[var(--color-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
      >
        <Icons.x className="size-4" />
      </button>
    </div>
  );
}
