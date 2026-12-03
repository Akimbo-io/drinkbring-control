"use client";

/** What one row of the list shows: the signs under the name and the action button. */
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { eur } from "@/lib/format";
import { stockNotice } from "@/lib/catalog-stock";
import { oldProductLabel } from "@/lib/product-window";
import { rowDrift, rowHasContent, dedupState, flaggedImages, type ReviewRow } from "@/lib/sheet-review-store";
import { SLOT_LABELS } from "@/components/catalog/review/image-panel";

/** Duplicate / price-drift / image-flag chips for a row. Shared by the desktop
 *  table cell and the mobile card so the two never drift apart. Renders nothing
 *  when a row has no signals. */
export function RowSignals({ row }: { row: ReviewRow }) {
  const drift = rowDrift(row);
  const flags = flaggedImages(row);
  // A Код match is shown by its own group/drift chips; the duplicate chip is
  // about rows the shop has under another name or without a Код.
  const dedup = row.live != null ? "none" : dedupState(row);
  const dup = row.duplicate;
  const markedByHand = row.dedupMark === "duplicate";
  // New products only (an update keeps the live product's stock settings).
  const noQty = row.live == null && stockNotice(row) === "unknown";
  if (dedup === "none" && !drift && !flags.length && !noQty) return null;
  return (
    <>
      {noQty ? (
        <span
          className="ml-2 inline-flex items-center gap-1 rounded bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning"
          title="Няма количество във файла: продуктът ще излезе като изчерпан (0 бр.), докато не въведеш наличност."
        >
          <Icons.alert className="size-3 shrink-0" />
          Без количество
        </span>
      ) : null}
      {dedup !== "none" ? (
        <div>
          <span
            className={cn(
              "ml-2 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium",
              dedup === "duplicate" ? "bg-surface-3 text-cream-muted" : "bg-warning/15 text-warning",
            )}
            title={
              dup
                ? `${dedup === "duplicate" ? "В магазина" : "Прилича на"}: ${dup.name}` +
                  (dup.oldSince ? ` · ${oldProductLabel(dup.oldSince)}` : "") +
                  (dup.reasons?.length ? `\n${dup.reasons.join(", ")}` : "")
                : undefined
            }
          >
            {dedup === "duplicate" ? (
              <>
                <Icons.copy className="size-3 shrink-0" />
                {markedByHand ? "Маркиран като дубликат" : "Вече в магазина"}
              </>
            ) : (
              <>
                <Icons.alert className="size-3 shrink-0" /> Възможен дубликат
              </>
            )}
          </span>
          {dup ? (
            <span className="ml-2 mt-0.5 line-clamp-1 text-[10px] text-cream-faint">
              {dup.name}
            </span>
          ) : null}
        </div>
      ) : null}
      {drift ? (
        <div className="ml-2 flex flex-wrap items-center gap-1">
          {drift.price ? (
            <span
              className="inline-flex items-center gap-1 rounded bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning"
              title={`Във файла ${eur(drift.price.from)}, онлайн ${eur(drift.price.to)}`}
            >
              {drift.price.delta > 0 ? (
                <Icons.arrowUp className="size-3 shrink-0" />
              ) : (
                <Icons.arrowDown className="size-3 shrink-0" />
              )}
              Цена: файл {eur(drift.price.from)} → онлайн {eur(drift.price.to)}
            </span>
          ) : null}
          {drift.oos ? (
            <span className="inline-flex items-center gap-1 rounded bg-danger/15 px-1.5 py-0.5 text-[10px] font-medium text-danger">
              <Icons.alert className="size-3 shrink-0" />
              Онлайн: 0
              {row.quantity ? ` · по файла: ${row.quantity} бр.` : ""}
            </span>
          ) : null}
        </div>
      ) : null}
      {flags.length ? (
        <span
          className="ml-2 inline-flex max-w-[18rem] items-center gap-1 rounded bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning"
          title={flags.map((f) => `${SLOT_LABELS[f.slot]}: ${f.note}`).join("\n")}
        >
          <Icons.flag className="size-3 shrink-0" />
          <span className="truncate">
            {flags.length === 1
              ? `${SLOT_LABELS[flags[0].slot]}: ${flags[0].note}`
              : `${flags.length} проблема по снимките`}
          </span>
        </span>
      ) : null}
    </>
  );
}

export function RowAction({
  row,
  open,
  fullWidth,
  onOpen,
  onHide,
  onRestore,
}: {
  row: ReviewRow;
  open: boolean;
  /** Stretch the primary button to fill its container (mobile card layout). */
  fullWidth?: boolean;
  onOpen: () => void;
  /** Hide the row from the list (a flag, never a delete; undo in the toast). */
  onHide: () => void;
  /** Bring a hidden row back. */
  onRestore: () => void;
}) {
  if (row.hidden) {
    return (
      <div className={cn("flex items-center gap-2", fullWidth ? "" : "justify-end")}>
        <Button
          variant="secondary"
          size="sm"
          onClick={onRestore}
          className={cn(fullWidth && "flex-1 justify-center")}
        >
          <Icons.undo className="size-3.5" /> Върни
        </Button>
      </div>
    );
  }

  if (row.status === "created") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 text-[12px] text-success">
        <Icons.check className="size-3.5" />
        <span className="mono-num">
          {row.updated ? "обновен" : ""} #{row.productId}
        </span>
      </span>
    );
  }

  const busy = row.status === "describing" || row.status === "creating";
  // „Създай" only for a genuinely new, untouched product. A row already in the
  // shop (matched by Код) must never say „Създай" — creating it would duplicate
  // an existing product — and one that already has a description or slides is
  // past creating, so both read „Прегледай". A glance down the list then shows
  // what's left to make vs what's already there.
  const started = row.live != null || rowHasContent(row) || dedupState(row) === "duplicate";
  const label =
    row.status === "error" ? "Поправи" : started ? "Прегледай" : "Създай";

  return (
    <div className={cn("flex items-center gap-2", fullWidth ? "" : "justify-end lg:gap-1")}>
      <Button
        variant={
          open
            ? "secondary"
            : row.status === "error"
              ? "outline"
              : started
                ? "secondary"
                : "primary"
        }
        size="sm"
        onClick={onOpen}
        className={cn(fullWidth && "flex-1 justify-center")}
      >
        {busy ? (
          <Icons.loader className="size-3.5 animate-spin" />
        ) : started ? (
          <Icons.edit className="size-3.5" />
        ) : (
          <Icons.sparkles className="size-3.5" />
        )}
        {label}
      </Button>
      {!busy ? (
        <button
          type="button"
          onClick={onHide}
          aria-label="Скрий реда от списъка"
          title="Скрий от списъка (нищо не се изтрива)"
          className={cn(
            "grid shrink-0 cursor-pointer place-items-center rounded-md text-cream-faint transition-colors hover:bg-surface-2 hover:text-cream focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
            fullWidth
              ? "size-10 border border-line"
              : "-m-1.5 size-10 lg:m-0 lg:size-auto lg:p-1.5",
          )}
        >
          <Icons.eyeOff className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

// Long sheet labels shortened for the compact specs strip.
