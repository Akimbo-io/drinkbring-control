"use client";

/** What the drawer says when the product is, or may be, in the shop already. */
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { eur } from "@/lib/format";
import type { DuplicateMatch } from "@/lib/catalog-dedup";
import { oldProductLabel } from "@/lib/product-window";
import { rowDrift, type ReviewRow } from "@/lib/sheet-review-store";

/**
 * „What changed" banner at the top of the drawer, for a row already in the shop.
 * When the price or stock drifted from the file it's a loud amber callout naming
 * the difference (the price field below is highlighted to match); when nothing
 * changed it's a quiet line so the product isn't recreated by mistake. Everything
 * else in the drawer works as usual — edit, regenerate, or just push.
 */
export function ShopMatchCallout({ row }: { row: ReviewRow }) {
  const live = row.live;
  if (!live) return null; // not checked, or a genuinely new product
  const drift = rowDrift(row);

  if (!drift) {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-line bg-surface-2/60 px-3 py-2 text-[12px] text-cream-muted">
        <Icons.check className="mt-0.5 size-3.5 shrink-0 text-cream-faint" />
        <span>
          Вече е в магазина{row.sku ? ` (код ${row.sku})` : ""}, без промяна в цена или наличност.
        </span>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-warning/40 bg-warning/10 px-3.5 py-3">
      <div className="flex items-center gap-2 text-[13px] font-semibold text-warning">
        <Icons.alert className="size-4 shrink-0" />
        Вече е в магазина, но нещо се е променило
      </div>
      <div className="mt-2 space-y-1.5 text-[12.5px] text-cream">
        {drift.price ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-cream-muted">Цена:</span>
            <span className="mono-num">онлайн {eur(drift.price.to)}</span>
            <Icons.arrowRight className="size-3 shrink-0 text-cream-faint" aria-hidden />
            <span className="mono-num font-semibold">във файла {eur(drift.price.from)}</span>
            <span className="text-[11px] text-cream-faint">
              (онлайн е {drift.price.delta > 0 ? "по-скъпо" : "по-евтино"} с{" "}
              {eur(Math.abs(drift.price.delta))})
            </span>
          </div>
        ) : null}
        {drift.oos ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-danger">Изчерпан онлайн (наличност 0)</span>
            {row.quantity ? (
              <span className="text-cream-muted">, а по файла имаш {row.quantity} бр.</span>
            ) : null}
          </div>
        ) : null}
      </div>
      <p className="mt-2 text-[11px] text-cream-faint">
        Полето „Цена“ отдолу вече е със стойността от файла. Провери го (или регенерирай текст и снимки),
        после качи както обикновено.
      </p>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Possible-duplicate callout
--------------------------------------------------------------------------- */
export function DuplicateCallout({
  dup,
  alternatives,
  offerPrice,
  state,
  mark,
  disabled,
  onMark,
}: {
  dup: DuplicateMatch | null;
  alternatives?: DuplicateMatch[];
  offerPrice: number | null;
  /** dedupState(row): the verdict after the reviewer's own mark. */
  state: "duplicate" | "possible" | "none";
  mark?: ReviewRow["dedupMark"];
  disabled?: boolean;
  /** Set or clear the reviewer's mark (undefined = back to the automatic check). */
  onMark: (mark: ReviewRow["dedupMark"]) => void;
}) {
  const strong = state !== "none";
  // % the offer price sits above/below the price we already list. A wide gap is
  // the tell-tale of a false positive (e.g. a €12 wine matched to a €40 bottle).
  const delta =
    dup && offerPrice != null && dup.price != null && dup.price !== 0
      ? Math.round(((offerPrice - dup.price) / dup.price) * 100)
      : null;
  const pct = dup ? Math.round(dup.confidence * 100) : null;
  const title =
    mark === "duplicate"
      ? "Маркиран като дубликат"
      : mark === "not-duplicate"
        ? "Отбелязан като нов продукт"
        : state === "duplicate"
          ? "Вече го има в магазина"
          : "Възможен дубликат: провери";

  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-xl border px-3.5 py-3",
        state === "possible" ? "border-warning/40 bg-warning/5" : "border-line bg-surface",
      )}
    >
      <div
        className={cn(
          "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full",
          state === "possible" ? "bg-warning/15 text-warning" : "bg-surface-2 text-cream-muted",
        )}
      >
        {state === "duplicate" ? (
          <Icons.copy className="size-3.5" />
        ) : state === "possible" ? (
          <Icons.alert className="size-3.5" />
        ) : (
          <Icons.check className="size-3.5" />
        )}
      </div>

      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className={cn(
              "text-[12px] font-semibold",
              state === "possible" ? "text-warning" : strong ? "text-cream" : "text-cream-muted",
            )}
          >
            {title}
          </span>
          {pct != null && dup?.by !== "code" ? (
            <span className="mono-num rounded-full bg-surface-2 px-2 py-px text-[10.5px] font-medium text-cream-faint">
              {pct}% съвпадение на думите
            </span>
          ) : null}
          {dup?.oldSince ? (
            <span
              className="rounded-full bg-surface-2 px-2 py-px text-[10.5px] font-medium text-cream-faint"
              title={`Последна промяна в магазина: ${dup.oldSince}. Ботовете не обработват този продукт, но той съществува, затова не го създавай наново.`}
            >
              {oldProductLabel(dup.oldSince)}
            </span>
          ) : null}
        </div>

        {dup ? (
          <>
            {dup.url ? (
              <a
                href={dup.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex max-w-full items-center gap-1 text-[13px] font-medium text-cream underline-offset-2 hover:text-brass hover:underline"
              >
                <span className="truncate">{dup.name}</span>
                <Icons.external className="size-3 shrink-0 text-cream-faint" />
              </a>
            ) : (
              <p className="truncate text-[13px] font-medium text-cream">{dup.name}</p>
            )}

            {state === "possible" && dup.reasons?.length ? (
              <p className="text-[11.5px] text-cream-muted">Разлика: {dup.reasons.join(", ")}</p>
            ) : null}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
              <span className="text-cream-muted">
                в магазина <span className="mono-num font-medium text-cream">{eur(dup.price)}</span>
              </span>
              {offerPrice != null ? (
                <span className="text-cream-muted">
                  в офертата <span className="mono-num font-medium text-cream">{eur(offerPrice)}</span>
                </span>
              ) : null}
              {delta != null ? (
                <span className="mono-num rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-cream-muted">
                  {delta > 0 ? "+" : ""}
                  {delta}% разлика
                </span>
              ) : null}
            </div>
          </>
        ) : null}

        {alternatives && alternatives.length > 0 ? (
          <div className="text-[11px] text-cream-faint">
            Друг близък:{" "}
            {alternatives.map((a, i) => (
              <span key={a.productId} className="block py-1.5 md:inline md:py-0">
                {i > 0 ? <span className="hidden md:inline">, </span> : null}
                {a.url ? (
                  <a
                    href={a.url}
                    target="_blank"
                    rel="noreferrer"
                    className="hover:text-brass hover:underline"
                  >
                    {a.name}
                  </a>
                ) : (
                  a.name
                )}
              </span>
            ))}
          </div>
        ) : null}

        {/* The reviewer settles it. Only a flag on this review row: nothing is
            deleted and the shop is not touched. */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {state !== "duplicate" ? (
            <Button variant="secondary" size="sm" disabled={disabled} onClick={() => onMark("duplicate")}>
              <Icons.copy className="size-3.5" /> Маркирай като дубликат
            </Button>
          ) : null}
          {state !== "none" ? (
            <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onMark("not-duplicate")}>
              <Icons.packagePlus className="size-3.5" /> Не е дубликат, нов е
            </Button>
          ) : null}
          {mark ? (
            <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onMark(undefined)}>
              <Icons.undo className="size-3.5" /> Махни моята отметка
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
