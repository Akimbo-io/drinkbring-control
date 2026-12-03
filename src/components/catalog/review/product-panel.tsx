"use client";

/** The product drawer: every field, the texts, and the create / update button. */
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Icons } from "@/components/ui/icons";
import { eur } from "@/lib/format";
import { toMetaDescription } from "@/lib/seo-text";
import { stockNotice } from "@/lib/catalog-stock";
import type { CcCategory } from "@/lib/cloudcart";
import { CategorySelect } from "@/components/catalog/category-select";
import { rowDrift, dedupState, type ReviewRow } from "@/lib/sheet-review-store";
import { StatusBadge, SectionLabel, FIELD_BASE, Field, IconBtn } from "@/components/catalog/review/parts";
import { type SlotKey, ImagePanel } from "@/components/catalog/review/image-panel";
import { RelatedProducts } from "@/components/catalog/review/related-products";
import { ShopMatchCallout, DuplicateCallout } from "@/components/catalog/review/duplicate";

const SHORT_SPEC_LABEL: Record<string, string> = {
  "Сорт грозде": "Сорт",
  Алкохол: "Алк",
};

/** Parse the parser's "Label: value · Label: value" spec line into pairs for a
 *  styled, read-only display. Splits on the FIRST ": " so values keep any colon. */
function parseSpecs(specs: string): Array<[label: string, value: string]> {
  return specs
    .split(" · ")
    .map((p) => {
      const i = p.indexOf(": ");
      return (i === -1 ? ["", p] : [p.slice(0, i), p.slice(i + 2)]) as [string, string];
    })
    .filter(([, v]) => v.trim().length > 0);
}

/** Sheet facts as a scannable label-over-value grid instead of a run-on strip. */
function SpecsCard({ specs }: { specs: string }) {
  const pairs = parseSpecs(specs);
  if (pairs.length === 0) return null;
  return (
    <section className="space-y-2">
      <SectionLabel icon={Icons.sheet}>Данни от офертата</SectionLabel>
      <div className="flex flex-wrap gap-x-8 gap-y-3 rounded-xl border border-line bg-surface px-4 py-3">
        {pairs.map(([label, value]) => (
          <div key={label || value} className="min-w-0">
            {label ? (
              <div className="text-[10px] uppercase tracking-[0.14em] text-cream-faint">
                {SHORT_SPEC_LABEL[label] ?? label}
              </div>
            ) : null}
            <div className="mt-0.5 truncate text-[13.5px] font-medium text-cream" title={value}>
              {value}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function ProductPanel({
  row,
  categories,
  position,
  queueTotal,
  onPrev,
  onNext,
  onPatch,
  onGenerate,
  onGenerateImages,
  onGenerateSlide,
  onUploadSource,
  onUploadBrandLogo,
  onChange,
  onSubheadingChange,
  onConfirm,
  awaitingDupConfirm,
  onCancelDupConfirm,
  onClose,
  onSaveForFrina,
}: {
  row: ReviewRow;
  categories: CcCategory[];
  /** 1-based place in the queue of rows still awaiting review. */
  position: number;
  queueTotal: number;
  /** Absent at the ends of the queue — the arrow renders disabled. */
  onPrev?: () => void;
  onNext?: () => void;
  onPatch: (patch: Partial<ReviewRow>) => void;
  onGenerate: () => void;
  onGenerateImages: (manualSource?: string) => void;
  /** Generate/regenerate ONE image slide (Студио / Марка / Сцена) on its own. */
  onGenerateSlide: (slide: SlotKey, manualSource?: string) => Promise<void>;
  /** Upload the operator's own source photo; returns the stored URL after it is
   *  persisted as the row's source. */
  onUploadSource: (file: File) => Promise<string>;
  /** Upload the brand's real logo (stored once per brand) and redraw Марка. */
  onUploadBrandLogo: (file: File) => Promise<void>;
  onChange: (v: string) => void;
  onSubheadingChange: (v: string) => void;
  onConfirm: () => void;
  /** True once the reviewer clicked "create" on a likely-duplicate row, so the
   *  action area shows a "create anyway?" confirm instead of the normal button. */
  awaitingDupConfirm: boolean;
  onCancelDupConfirm: () => void;
  onClose: () => void;
  /** Operator side only: save the whole prepared batch for Frina (closes this
   *  panel and opens the save dialog). Absent when reviewing a saved batch. */
  onSaveForFrina?: () => void;
}) {
  const describing = row.status === "describing";
  const creating = row.status === "creating";
  const busy = describing || creating;
  const hasDesc = row.description.trim().length > 0;
  const words = hasDesc ? row.description.trim().split(/\s+/).length : 0;

  // The meta CloudCart will ship. Left alone it tracks the description (which is
  // exactly what the server does on create), so the field shows the real value
  // instead of an empty box that silently fills itself later.
  const seoAuto = toMetaDescription(row.description || "");
  const seoValue = row.seoDescription ?? seoAuto;
  const seoIsCustom = row.seoDescription != null;

  // Drift vs the live shop, if this row is already online — drives the „what
  // changed" callout and the highlight on the price field.
  const drift = rowDrift(row);
  // Matched in the shop by Код → the push updates it in place, not creates.
  const inShop = row.live != null;

  return (
    <div className="flex h-full max-h-[100dvh] flex-col sm:h-full sm:max-h-[92vh]">
      {/* Header — which product you're on, and how to move through the queue. */}
      <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-4 py-3 sm:px-5">
        <div className="min-w-0 flex-1">
          <h2 className="display truncate text-[15px] font-semibold tracking-[-0.02em]" title={row.name}>
            {row.name || "Без име"}
          </h2>
          <p className="mt-0.5 text-[11px] text-cream-faint">
            <span className="mono-num">
              {position} от {queueTotal}
            </span>{" "}
            за преглед
          </p>
        </div>
        {/* The ledger behind already carries the status; on a phone the title
            needs the room more. */}
        <span className="hidden sm:inline-flex">
          <StatusBadge status={row.status} />
        </span>
        <div className="flex items-center gap-1">
          <IconBtn label="Предишен продукт" onClick={onPrev} disabled={!onPrev || busy}>
            <Icons.chevronLeft className="size-4" />
          </IconBtn>
          <IconBtn label="Следващ продукт" onClick={onNext} disabled={!onNext || busy}>
            <Icons.chevronRight className="size-4" />
          </IconBtn>
          <IconBtn label="Затвори" onClick={onClose} disabled={busy}>
            <Icons.x className="size-4" />
          </IconBtn>
        </div>
      </header>

      {/* Body — text left, photos right, scrolling as one. */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* The single-column case needs minmax(0,1fr) too: an implicit `auto`
            track can't shrink below its content, so the panel overflowed the
            drawer on a phone. */}
        <div className="grid grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_21rem]">
          <div className="min-w-0 space-y-4 p-4 sm:p-5">
            {/* Already in the shop? Show what drifted, up top, before anything else. */}
            <ShopMatchCallout row={row} />

            {/* Read-only sheet facts — the exact data the description AI is handed. */}
            {row.specs ? <SpecsCard specs={row.specs} /> : null}

            {/* Duplicate check: an existing product this row looks like (or the
                reviewer's own mark), with the buttons to settle it. A Код match
                is covered by the shop callout above. */}
            {!inShop && (row.duplicate || row.dedupMark) ? (
              <DuplicateCallout
                dup={row.duplicate ?? null}
                alternatives={row.alternatives}
                offerPrice={row.price}
                state={dedupState(row)}
                mark={row.dedupMark}
                disabled={busy}
                onMark={(dedupMark) => onPatch({ dedupMark })}
              />
            ) : null}

            {/* What actually gets uploaded, kept separate from the offer facts
                above: that block is what the sheet said, this is what goes to
                CloudCart — and in a drawer it's the only place to correct it. */}
            <section className="space-y-2.5">
              <SectionLabel icon={Icons.tag}>Данни за продукта</SectionLabel>
              <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_1.4fr]">
                <Field label="Код">
                  <input
                    value={row.sku ?? ""}
                    placeholder="—"
                    disabled={busy}
                    onChange={(e) => onPatch({ sku: e.target.value || null })}
                    className={cn(FIELD_BASE, "mono-num text-base sm:text-[13px]")}
                  />
                </Field>
                <Field label="Цена" hint={drift?.price ? `онлайн ${eur(drift.price.to)}` : "EUR"}>
                  <div className="relative">
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      value={row.price == null ? "" : String(row.price)}
                      placeholder="—"
                      disabled={busy}
                      onChange={(e) =>
                        onPatch({ price: e.target.value === "" ? null : Number(e.target.value) })
                      }
                      className={cn(
                        FIELD_BASE,
                        "mono-num pr-7 text-base font-medium sm:text-[13px]",
                        // Native spinners would sit on top of the € suffix.
                        "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
                        // Price drifted from the live shop — call the field out.
                        drift?.price && "border-warning/60 ring-1 ring-warning/40",
                      )}
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[12px] text-cream-faint">
                      €
                    </span>
                  </div>
                </Field>
                <Field
                  label="Количество"
                  hint={row.live?.qty != null ? `онлайн ${row.live.qty} бр.` : "бр."}
                >
                  <input
                    type="number"
                    inputMode="numeric"
                    step="1"
                    min="0"
                    value={row.quantity == null ? "" : String(row.quantity)}
                    placeholder="0"
                    disabled={busy}
                    onChange={(e) =>
                      onPatch({
                        quantity:
                          e.target.value === ""
                            ? null
                            : Math.max(0, Math.floor(Number(e.target.value))),
                      })
                    }
                    className={cn(
                      FIELD_BASE,
                      "mono-num text-base font-medium sm:text-[13px]",
                      "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
                    )}
                  />
                </Field>
                <Field label="Категория">
                  <CategorySelect
                    categories={categories}
                    value={row.categoryId}
                    disabled={busy}
                    onChange={(id) => onPatch({ categoryId: id })}
                    className={cn(FIELD_BASE, "text-base sm:text-[13px]")}
                  />
                </Field>
              </div>

{/* Stock tracking only matters on create: an update in place never
                  touches the existing product's tracking setting. */}
              {row.live == null ? (
                <>
                  {stockNotice(row) ? (
                    <p className="flex items-start gap-1.5 rounded-md bg-warning/10 px-2.5 py-2 text-[12px] text-warning">
                      <Icons.alert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                      <span>
                        {stockNotice(row) === "unknown"
                          ? "Няма количество във файла. Продуктът ще излезе в магазина като изчерпан (0 бр.), докато не въведеш наличност тук или в CloudCart."
                          : "Количеството е 0. Продуктът ще излезе в магазина като изчерпан и няма да може да се поръча."}
                      </span>
                    </p>
                  ) : null}
                  <label className="mt-1 flex cursor-pointer select-none items-start gap-2.5 text-[12.5px] text-cream-muted">
                    <input
                      type="checkbox"
                      checked={row.sellWithoutStock === true}
                      disabled={busy}
                      onChange={(e) => onPatch({ sellWithoutStock: e.target.checked })}
                      className="mt-0.5 size-4 shrink-0 accent-brass"
                    />
                    <span>
                      Продавай и без наличност
                      <span className="text-cream-faint">
                        {" "}· по подразбиране магазинът следи количеството и спира продажбата при 0 бр.
                        Отметни само ако продуктът се поръчва при доставчика.
                      </span>
                    </span>
                  </label>
                </>
              ) : null}
            </section>

            {/* The fields the shop renders, in the order it renders them, plus
                the SEO meta that rides along with them. */}
            <section className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SectionLabel icon={Icons.pen}>Текст за магазина</SectionLabel>
                {hasDesc && !busy ? (
                  <button
                    type="button"
                    onClick={onGenerate}
                    className="-mx-2 -my-2 flex items-center gap-1.5 rounded px-2 py-2 text-[11px] text-cream-faint transition-colors hover:text-brass"
                  >
                    <Icons.refresh className="size-3" /> Напиши наново с AI
                  </button>
                ) : null}
              </div>

              <Field label="Заглавие" hint="името на продукта в магазина">
                <input
                  value={row.name}
                  disabled={busy}
                  onChange={(e) => onPatch({ name: e.target.value })}
                  placeholder="напр. Червено вино Le Petit Balthazar Merlot 750мл. 11%"
                  className={cn(
                    FIELD_BASE,
                    "display text-base font-semibold tracking-[-0.02em] sm:text-[15.5px]",
                  )}
                />
              </Field>

              {/* Shop convention: category word + Cyrillic name + volume + ABV. */}
              <Field label="Подзаглавие" hint="редът точно под заглавието">
                <input
                  value={row.subheading ?? ""}
                  placeholder="напр. Уиски Аберлор 10 г. 700 мл 40%"
                  disabled={creating}
                  maxLength={120}
                  onChange={(e) => onSubheadingChange(e.target.value)}
                  className={cn(FIELD_BASE, "text-base text-cream-muted sm:text-[13px]")}
                />
              </Field>

              <div className="space-y-1.5">
                <Field label="SEO описание" hint="текстът в Google, до 160 знака">
                  <input
                    value={seoValue}
                    placeholder="Взима се от описанието, ако го оставиш празно."
                    disabled={creating}
                    maxLength={160}
                    // Empty means "derive it", which is what create actually
                    // does — storing "" would show „Ръчно написано“ while still
                    // shipping the derived meta.
                    onChange={(e) => onPatch({ seoDescription: e.target.value || undefined })}
                    className={cn(FIELD_BASE, "text-base text-cream-muted sm:text-[12.5px]")}
                  />
                </Field>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10.5px] text-cream-faint">
                    {seoIsCustom ? "Собствен текст." : "Автоматично от описанието."}
                  </span>
                  <span className="flex items-center gap-3">
                    {seoIsCustom ? (
                      <button
                        type="button"
                        onClick={() => onPatch({ seoDescription: undefined })}
                        className="-my-2 py-2 text-[10.5px] text-cream-faint underline-offset-2 transition-colors hover:text-brass hover:underline"
                      >
                        Върни автоматичното
                      </button>
                    ) : null}
                    <span className="mono-num text-[10.5px] text-cream-faint">{seoValue.length}/160</span>
                  </span>
                </div>
              </div>

              <Field label="Описание" hint="основният текст на страницата">
                {describing ? (
                  <div className="space-y-2.5 rounded-lg border border-line bg-surface-2/40 px-3 py-3">
                    <div className="flex items-center gap-2 text-[12px] text-cream-muted">
                      <Icons.loader className="size-3.5 animate-spin text-brass" /> Пиша описание…
                    </div>
                    <div className="h-3 w-full animate-pulse rounded bg-surface-2" />
                    <div className="h-3 w-11/12 animate-pulse rounded bg-surface-2" />
                    <div className="h-3 w-4/5 animate-pulse rounded bg-surface-2" />
                    <div className="h-3 w-2/3 animate-pulse rounded bg-surface-2" />
                  </div>
                ) : (
                  <Textarea
                    value={row.description}
                    disabled={creating}
                    onChange={(e) => onChange(e.target.value)}
                    placeholder="Напиши описанието тук, или го генерирай с AI от данните в офертата…"
                    className={cn(FIELD_BASE, "min-h-44 leading-relaxed sm:text-[13.5px]")}
                  />
                )}
              </Field>

              {!describing ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {hasDesc ? (
                    <span className="text-[11px] tabular-nums text-cream-faint">{words} думи</span>
                  ) : (
                    <span className="text-[11px] text-cream-faint">
                      AI пише подзаглавието и описанието от данните в офертата.
                    </span>
                  )}
                  {!hasDesc ? (
                    <Button variant="primary" size="sm" onClick={onGenerate} disabled={creating}>
                      <Icons.sparkles className="size-3.5" /> Генерирай с AI
                    </Button>
                  ) : null}
                </div>
              ) : null}

              {row.status === "error" && !hasDesc && row.error && !describing ? (
                <p className="flex items-start gap-1.5 text-[12px] text-danger">
                  <Icons.alert className="mt-px size-3.5 shrink-0" /> {row.error}
                </p>
              ) : null}
            </section>

            {/* The storefront cross-sell block, decided before the product
                exists. Same-brand siblings, ticked here, written on create. */}
            <RelatedProducts
              key={row.id}
              row={row}
              categoryName={categories.find((c) => c.id === row.categoryId)?.name ?? null}
              disabled={busy}
              onPatch={onPatch}
            />
          </div>

          {/* Images — 3-slide pipeline (clean white + AI scene + label close-up).
              Source ref photo is found via image search, then Valentin's prompts
              run on top. Takes ~1–3 minutes; the row keeps working. */}
          <div className="min-w-0 border-t border-line bg-surface-2/25 p-4 sm:p-5 md:border-l md:border-t-0">
            <ImagePanel
              key={row.id}
              row={row}
              onGenerate={onGenerateImages}
              onGenerateSlide={onGenerateSlide}
              onUploadSource={onUploadSource}
              onUploadBrandLogo={onUploadBrandLogo}
              onPatch={onPatch}
            />
          </div>
        </div>
      </div>

      {/* Footer — pinned, so „Потвърди и създай“ never scrolls out of reach. On a
          phone it stacks: helper text on top, the primary action full-width at
          the bottom, thumb-reachable. */}
      <div className="flex shrink-0 flex-col gap-3 border-t border-line bg-surface px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:px-5">
        {/* Batch-level hand-off, reachable from inside the panel (the top-bar
            button is hidden behind this drawer while it's open). Closes the
            panel and opens the save dialog. Operator side only. */}
        {onSaveForFrina && !awaitingDupConfirm ? (
          <Button variant="outline" size="sm" onClick={onSaveForFrina} disabled={busy}>
            <Icons.inbox className="size-3.5" /> Запази за Фрина
          </Button>
        ) : null}
        {row.status === "error" && hasDesc && row.error ? (
          <p className="flex items-start gap-1.5 text-[12px] text-danger">
            <Icons.alert className="mt-px size-3.5 shrink-0" /> {row.error}
          </p>
        ) : awaitingDupConfirm ? (
          <p className="text-[12px] text-warning">
            {row.duplicate
              ? <>Изглежда, че вече съществува: „{row.duplicate.name}“. Създай нов въпреки това?</>
              : "Маркиран е като дубликат. Създай нов въпреки това?"}
          </p>
        ) : inShop ? (
          <span className="text-[11.5px] text-cream-faint">
            Обновяваме съществуващия продукт (код {row.sku}). Снимките и връзките остават.
          </span>
        ) : !hasDesc ? (
          <span className="text-[11.5px] text-cream-faint">
            Описанието е задължително, преди да създадеш продукта.
          </span>
        ) : (
          <span className="text-[11.5px] text-cream-faint">
            След създаване се отваря следващият продукт.
          </span>
        )}
        {awaitingDupConfirm ? (
          <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
            <Button variant="ghost" size="sm" onClick={onCancelDupConfirm} disabled={busy}>
              Отказ
            </Button>
            <Button variant="danger" size="sm" onClick={onConfirm} disabled={busy || !hasDesc} className="flex-1 justify-center sm:flex-none">
              {creating ? <Icons.loader className="size-3.5 animate-spin" /> : <Icons.packagePlus className="size-3.5" />}
              Създай въпреки това
            </Button>
          </div>
        ) : (
          <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
            <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
              Затвори
            </Button>
            {/* Update needs no fresh description (she may only be fixing a price);
                create still requires one. */}
            <Button
              variant="primary"
              size="sm"
              onClick={onConfirm}
              disabled={busy || (!inShop && !hasDesc)}
              className="flex-1 justify-center sm:flex-none"
            >
              {creating ? (
                <Icons.loader className="size-3.5 animate-spin" />
              ) : inShop ? (
                <Icons.refresh className="size-3.5" />
              ) : (
                <Icons.packagePlus className="size-3.5" />
              )}
              {inShop ? "Потвърди и обнови" : "Потвърди и създай"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
