"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/input";
import { Icons } from "@/components/ui/icons";
import { Table, THead, TBody, Tr, Th, Td } from "@/components/ui/table";
import { eur } from "@/lib/format";
import { resolveCategoryId } from "@/lib/category-map";
import type { CcCategory } from "@/lib/cloudcart";
import { CategorySelect } from "@/components/catalog/category-select";
import {
  readStored,
  saveState,
  clearReview,
  type ReviewRow,
  type ReviewState,
  type RowStatus,
  type RowImages,
} from "@/lib/sheet-review-store";

/* ---------------------------------------------------------------------------
   Status presentation
--------------------------------------------------------------------------- */
const STATUS: Record<
  RowStatus,
  { label: string; tone: React.ComponentProps<typeof Badge>["tone"]; spin?: boolean }
> = {
  pending: { label: "Чака", tone: "neutral" },
  describing: { label: "Пиша описание", tone: "brass", spin: true },
  review: { label: "Прегледай", tone: "warning" },
  creating: { label: "Създавам", tone: "brass", spin: true },
  created: { label: "Създаден", tone: "success" },
  error: { label: "Грешка", tone: "danger" },
};

function StatusBadge({ status }: { status: RowStatus }) {
  const s = STATUS[status];
  return (
    <Badge tone={s.tone} className="whitespace-nowrap">
      {s.spin ? (
        <Icons.loader className="size-3 animate-spin" />
      ) : status === "created" ? (
        <Icons.check className="size-3" />
      ) : null}
      {s.label}
    </Badge>
  );
}

/* ---------------------------------------------------------------------------
   Inline editable cell
--------------------------------------------------------------------------- */
function CellInput({
  value,
  onChange,
  type = "text",
  align = "left",
  placeholder,
  disabled,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  type?: "text" | "number";
  align?: "left" | "right";
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <input
      type={type}
      inputMode={type === "number" ? "decimal" : undefined}
      step={type === "number" ? "0.01" : undefined}
      min={type === "number" ? "0" : undefined}
      value={value}
      placeholder={placeholder}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        "w-full rounded-md border border-transparent bg-transparent px-2 py-1.5 text-[13px] text-cream",
        "transition-colors placeholder:text-cream-faint",
        "hover:border-line hover:bg-surface-2",
        "focus:border-brass focus:bg-surface focus:outline-none",
        "disabled:cursor-default disabled:opacity-100 disabled:hover:border-transparent disabled:hover:bg-transparent",
        align === "right" && "text-right mono-num",
        className,
      )}
    />
  );
}

/* ---------------------------------------------------------------------------
   Main
--------------------------------------------------------------------------- */
export function ReviewSheet({ categories }: { categories: CcCategory[] }) {
  const router = useRouter();
  // undefined = not loaded yet, null = nothing to review, object = loaded.
  const [state, setState] = React.useState<ReviewState | null | undefined>(undefined);
  const [pendingDelete, setPendingDelete] = React.useState<string | null>(null);
  // Which rows have their description+images panel open (independent of status).
  const [expanded, setExpanded] = React.useState<Set<string>>(() => new Set());

  // Load from the browser store once, on mount. sessionStorage isn't available
  // during SSR, so this one-time read into state must happen post-mount (doing
  // it in a render/initializer would cause a hydration mismatch).
  React.useEffect(() => {
    const stored = readStored();
    let next: ReviewState | null = null;
    if (stored?.kind === "state") {
      next = { rows: stored.rows, mapping: stored.mapping, fileName: stored.fileName };
    } else if (stored?.kind === "parsed") {
      // Fresh hand-off from the upload card: initialise review rows.
      next = {
        rows: stored.rows.map((r, i) => ({
          id: `r${i}`,
          name: r.name,
          sku: r.sku,
          category: r.category,
          categoryId: resolveCategoryId(r.category),
          price: r.price,
          status: "pending" as const,
          description: "",
        })),
        mapping: stored.mapping,
        fileName: stored.fileName,
      };
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time browser-store load, see comment above
    setState(next);
    // Auto-open the first product so the description + images panel is
    // immediately visible (otherwise it isn't obvious rows expand).
    const firstPending = next?.rows.find((r) => r.status !== "created");
    if (firstPending) setExpanded(new Set([firstPending.id]));
  }, []);

  // Persist on every change so a refresh restores the same view.
  React.useEffect(() => {
    if (state) saveState(state);
  }, [state]);

  const patchRow = React.useCallback((id: string, patch: Partial<ReviewRow>) => {
    setState((prev) =>
      prev ? { ...prev, rows: prev.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) } : prev,
    );
  }, []);

  const removeRow = React.useCallback((id: string) => {
    setState((prev) => (prev ? { ...prev, rows: prev.rows.filter((r) => r.id !== id) } : prev));
    setPendingDelete(null);
  }, []);

  const toggleExpand = React.useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const collapse = React.useCallback((id: string) => {
    setExpanded((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const getRow = React.useCallback(
    (id: string) => state?.rows.find((r) => r.id === id),
    [state],
  );

  /* --- approve (generate description) --- */
  const startApprove = React.useCallback(
    async (id: string) => {
      const row = getRow(id);
      if (!row) return;
      patchRow(id, { status: "describing", error: undefined });
      try {
        const res = await fetch("/api/catalog/approve-product", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "describe",
            product: { name: row.name, sku: row.sku, category: row.category },
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { description?: string; error?: string };
        if (!res.ok || !data.description) throw new Error(data.error || `HTTP ${res.status}`);
        patchRow(id, { status: "review", description: data.description });
      } catch (e) {
        patchRow(id, { status: "error", error: (e as Error).message });
      }
    },
    [getRow, patchRow],
  );

  /* --- confirm (create product + variant) --- */
  const confirmCreate = React.useCallback(
    async (id: string) => {
      const row = getRow(id);
      if (!row) return;
      patchRow(id, { status: "creating", error: undefined });
      try {
        const res = await fetch("/api/catalog/approve-product", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "create",
            product: {
              name: row.name,
              sku: row.sku,
              categoryId: row.categoryId,
              category: row.category,
              price: row.price,
              description: row.description,
            },
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          productId?: number;
          warn?: string;
          error?: string;
        };
        if (!res.ok || !data.productId) throw new Error(data.error || `HTTP ${res.status}`);
        patchRow(id, { status: "created", productId: data.productId, warn: data.warn, error: undefined });
        collapse(id); // done — fold the panel away, row goes green
      } catch (e) {
        patchRow(id, { status: "error", error: (e as Error).message });
      }
    },
    [getRow, patchRow, collapse],
  );

  /* --- generate images (streams the 3-slide pipeline) --- */
  const startImages = React.useCallback(
    async (id: string, opts?: { sourceUrl?: string }) => {
      const row = getRow(id);
      if (!row) return;
      const manualSource = opts?.sourceUrl ?? row.images?.manualSource;
      let acc: RowImages = { status: "running", steps: {}, confidence: null, manualSource };
      patchRow(id, { images: { ...acc } });
      try {
        const res = await fetch("/api/catalog/generate-images", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: row.name,
            sku: row.sku,
            category: row.category,
            sourceUrl: opts?.sourceUrl || null,
          }),
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let idx: number;
          while ((idx = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, idx).trim();
            buf = buf.slice(idx + 1);
            if (!line) continue;
            let ev: Record<string, unknown>;
            try {
              ev = JSON.parse(line);
            } catch {
              continue;
            }
            if (ev.event === "step") {
              const step = ev.step as keyof NonNullable<RowImages["steps"]>;
              acc = { ...acc, steps: { ...acc.steps, [step]: ev.status as string } };
              if (step === "source" && ev.status === "ok") {
                acc.source = (ev.url as string) ?? null;
                acc.confidence = (ev.confidence as number) ?? null;
              }
              if (ev.status === "ok" && ev.url) {
                if (step === "slide1") acc.slide1 = ev.url as string;
                else if (step === "slide2") acc.slide2 = ev.url as string;
                else if (step === "slide3") acc.slide3 = ev.url as string;
              }
              patchRow(id, { images: { ...acc } });
            } else if (ev.event === "done") {
              const slides = (ev.slides ?? {}) as Record<string, string>;
              acc = {
                ...acc,
                status: "ready",
                source: (ev.source as string) ?? acc.source,
                confidence: (ev.sourceConfidence as number) ?? acc.confidence,
                slide1: slides.slide1 ?? acc.slide1,
                slide2: slides.slide2 ?? acc.slide2,
                slide3: slides.slide3 ?? acc.slide3,
                warnings: (ev.warnings as string[]) ?? [],
              };
              if (!acc.slide1 && !acc.slide2 && !acc.slide3) {
                acc.status = "error";
                acc.error = (acc.warnings && acc.warnings[0]) || "Неуспешно генериране на снимки.";
              }
              patchRow(id, { images: { ...acc } });
            }
          }
        }
      } catch (e) {
        patchRow(id, {
          images: { status: "error", error: (e as Error).message, manualSource },
        });
      }
    },
    [getRow, patchRow],
  );

  const newFile = () => {
    clearReview();
    router.push("/catalog");
  };

  /* --- render guards --- */
  if (state === undefined) {
    return (
      <div className="flex items-center justify-center gap-2 py-20 text-sm text-cream-muted">
        <Icons.loader className="size-4 animate-spin text-brass" /> Зареждане…
      </div>
    );
  }

  if (!state || state.rows.length === 0) {
    return (
      <div className="rounded-xl border border-line card-varnish px-6 py-16 text-center">
        <Icons.sheet className="mx-auto size-8 text-cream-faint" />
        <p className="mt-4 text-sm text-cream-muted">
          {state ? "Всички редове са обработени." : "Няма продукти за преглед."}
        </p>
        <Button variant="secondary" size="sm" className="mt-5" onClick={newFile}>
          <Icons.upload /> Към качването
        </Button>
      </div>
    );
  }

  const total = state.rows.length;
  const created = state.rows.filter((r) => r.status === "created").length;
  const errored = state.rows.filter((r) => r.status === "error").length;
  const remaining = total - created;

  return (
    <div className="space-y-5">
      {/* Summary strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line card-varnish px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Stat label="Общо" value={total} />
          <Stat label="Одобрени" value={created} tone="success" />
          <Stat label="Остават" value={remaining} tone={remaining ? "brass" : "muted"} />
          {errored ? <Stat label="Грешки" value={errored} tone="danger" /> : null}
          <span className="hidden text-[12px] text-cream-faint sm:inline">· {state.fileName}</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="hidden h-1.5 w-40 overflow-hidden rounded-full bg-surface-2 md:block">
            <div
              className="h-full rounded-full bg-success transition-all duration-500"
              style={{ width: `${Math.round((created / total) * 100)}%` }}
            />
          </div>
          <Button variant="secondary" size="sm" onClick={newFile}>
            <Icons.upload /> Качи нов файл
          </Button>
        </div>
      </div>

      {/* The ledger */}
      <div className="rounded-xl border border-line card-varnish overflow-hidden">
        <Table>
          <THead className="sticky top-0 z-10 bg-surface/95 backdrop-blur">
            <Tr className="hover:bg-transparent">
              <Th className="w-10 text-center text-cream-faint">#</Th>
              <Th className="min-w-[16rem]">Наименование</Th>
              <Th className="w-28 hidden sm:table-cell">Код</Th>
              <Th className="w-56 hidden md:table-cell">Категория</Th>
              <Th className="w-28 text-right">Цена (€)</Th>
              <Th className="w-32 text-center">Статус</Th>
              <Th className="w-40 text-right">Действие</Th>
            </Tr>
          </THead>
          <TBody>
            {state.rows.map((row, i) => {
              const done = row.status === "created";
              const busy = row.status === "describing" || row.status === "creating";
              const editable = !done && !busy;
              return (
                <React.Fragment key={row.id}>
                  <Tr className={cn(done && "bg-success/5", row.status === "error" && "bg-danger/5")}>
                    <Td className="text-center tabular-nums text-cream-faint">{i + 1}</Td>

                    {/* Name */}
                    <Td>
                      {done ? (
                        <span className="block px-2 py-1.5 text-[13px] font-medium text-cream line-clamp-1">{row.name}</span>
                      ) : (
                        <CellInput value={row.name} disabled={!editable} onChange={(v) => patchRow(row.id, { name: v })} />
                      )}
                    </Td>

                    {/* SKU */}
                    <Td className="hidden sm:table-cell">
                      {done ? (
                        <span className="block px-2 py-1.5 text-[13px] mono-num text-cream-muted">{row.sku ?? "—"}</span>
                      ) : (
                        <CellInput value={row.sku ?? ""} placeholder="—" disabled={!editable} onChange={(v) => patchRow(row.id, { sku: v || null })} />
                      )}
                    </Td>

                    {/* Category */}
                    <Td className="hidden md:table-cell">
                      <div title={row.category ?? undefined}>
                        <CategorySelect
                          categories={categories}
                          value={row.categoryId}
                          disabled={!editable}
                          onChange={(id) => patchRow(row.id, { categoryId: id })}
                        />
                      </div>
                    </Td>

                    {/* Price — always EUR. Editable rows get a € suffix so the
                        unit reads the same as the created rows' eur() output. */}
                    <Td className="text-right">
                      {done ? (
                        <span className="block px-2 py-1.5 text-[13px] mono-num text-cream">{eur(row.price)}</span>
                      ) : (
                        <div className="relative">
                          <CellInput
                            type="number"
                            align="right"
                            placeholder="—"
                            disabled={!editable}
                            value={row.price == null ? "" : String(row.price)}
                            onChange={(v) => patchRow(row.id, { price: v === "" ? null : Number(v) })}
                            className="pr-6 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                          />
                          {row.price != null ? (
                            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[13px] text-cream-faint">
                              €
                            </span>
                          ) : null}
                        </div>
                      )}
                    </Td>

                    {/* Status */}
                    <Td className="text-center">
                      <StatusBadge status={row.status} />
                    </Td>

                    {/* Action */}
                    <Td className="text-right">
                      <RowAction
                        row={row}
                        expanded={expanded.has(row.id)}
                        pendingDelete={pendingDelete === row.id}
                        onToggle={() => toggleExpand(row.id)}
                        onAskDelete={() => setPendingDelete(row.id)}
                        onConfirmDelete={() => removeRow(row.id)}
                        onCancelDelete={() => setPendingDelete(null)}
                      />
                    </Td>
                  </Tr>

                  {/* Per-product panel: AI description + images. Shown whenever
                      the row is expanded (auto-open for the first product). */}
                  {expanded.has(row.id) && !done ? (
                    <Tr className="hover:bg-transparent">
                      <Td colSpan={7} className="bg-surface-2/40 p-0">
                        <ProductPanel
                          row={row}
                          onGenerate={() => startApprove(row.id)}
                          onChange={(v) => patchRow(row.id, { description: v })}
                          onConfirm={() => confirmCreate(row.id)}
                          onClose={() => collapse(row.id)}
                          onGenerateImages={(opts) => startImages(row.id, opts)}
                        />
                      </Td>
                    </Tr>
                  ) : null}

                  {done && row.warn ? (
                    <Tr className="hover:bg-transparent">
                      <Td colSpan={7} className="bg-warning/5 py-2">
                        <p className="px-2 text-[12px] text-warning">⚠ {row.warn}</p>
                      </Td>
                    </Tr>
                  ) : null}
                </React.Fragment>
              );
            })}
          </TBody>
        </Table>
      </div>

      <p className="text-[11px] text-cream-faint">
        Продуктите се създават като <strong className="text-cream-muted">чернови</strong> (скрити в магазина). Снимките
        се генерират и преглеждат тук; на сайта отиват само след одобрение. Редактирай преди да одобриш. Нищо не се
        изпраща, докато не натиснеш „Потвърди и създай“.
      </p>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Sub-components
--------------------------------------------------------------------------- */
function Stat({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: number;
  tone?: "default" | "success" | "brass" | "danger" | "muted";
}) {
  const color =
    tone === "success" ? "text-success" : tone === "danger" ? "text-danger" : tone === "brass" ? "text-brass" : tone === "muted" ? "text-cream-faint" : "text-cream";
  return (
    <span className="flex items-baseline gap-1.5">
      <span className={cn("display text-xl font-medium tabular-nums", color)}>{value}</span>
      <span className="text-[11px] uppercase tracking-[0.12em] text-cream-faint">{label}</span>
    </span>
  );
}

function RowAction({
  row,
  expanded,
  pendingDelete,
  onToggle,
  onAskDelete,
  onConfirmDelete,
  onCancelDelete,
}: {
  row: ReviewRow;
  expanded: boolean;
  pendingDelete: boolean;
  onToggle: () => void;
  onAskDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
}) {
  if (pendingDelete) {
    return (
      <div className="flex items-center justify-end gap-1.5">
        <span className="text-[12px] text-cream-muted">Изтрий?</span>
        <Button variant="danger" size="sm" onClick={onConfirmDelete}>Да</Button>
        <Button variant="ghost" size="sm" onClick={onCancelDelete}>Не</Button>
      </div>
    );
  }

  if (row.status === "created") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 text-[12px] text-success mono-num">
        <Icons.check className="size-3.5" /> #{row.productId}
      </span>
    );
  }

  const busy = row.status === "describing" || row.status === "creating";

  return (
    <div className="flex items-center justify-end gap-1">
      <Button
        variant={expanded ? "secondary" : row.status === "error" ? "outline" : "primary"}
        size="sm"
        onClick={onToggle}
      >
        {busy ? (
          <Icons.loader className="size-3.5 animate-spin" />
        ) : (
          <Icons.chevronDown className={cn("size-3.5 transition-transform", expanded && "rotate-180")} />
        )}
        {expanded ? "Скрий" : row.status === "error" ? "Поправи" : "Прегледай"}
      </Button>
      {!busy ? (
        <button
          type="button"
          onClick={onAskDelete}
          aria-label="Изтрий реда"
          className="rounded-md p-1.5 text-cream-faint transition-colors hover:bg-danger/10 hover:text-danger"
        >
          <Icons.trash className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

function ProductPanel({
  row,
  onGenerate,
  onChange,
  onConfirm,
  onClose,
  onGenerateImages,
}: {
  row: ReviewRow;
  onGenerate: () => void;
  onChange: (v: string) => void;
  onConfirm: () => void;
  onClose: () => void;
  onGenerateImages: (opts?: { sourceUrl?: string }) => void;
}) {
  const describing = row.status === "describing";
  const creating = row.status === "creating";
  const busy = describing || creating;
  const hasDesc = row.description.trim().length > 0;
  const words = hasDesc ? row.description.trim().split(/\s+/).length : 0;

  return (
    <div className="space-y-5 px-4 py-4">
      {/* AI description */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.12em] text-brass">
            <Icons.sparkles className="size-3.5" /> AI описание
          </div>
          {hasDesc && !busy ? (
            <button
              type="button"
              onClick={onGenerate}
              className="flex items-center gap-1 text-[11px] text-cream-faint transition-colors hover:text-brass"
            >
              <Icons.refresh className="size-3" /> Напиши наново
            </button>
          ) : null}
        </div>

        {describing ? (
          <div className="space-y-2.5 rounded-md border border-line bg-surface px-3 py-3">
            <div className="flex items-center gap-2 text-[12px] text-cream-muted">
              <Icons.loader className="size-3.5 animate-spin text-brass" /> Пиша описание…
            </div>
            <div className="h-3 w-full animate-pulse rounded bg-surface-2" />
            <div className="h-3 w-11/12 animate-pulse rounded bg-surface-2" />
            <div className="h-3 w-4/5 animate-pulse rounded bg-surface-2" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-surface-2" />
          </div>
        ) : hasDesc ? (
          <>
            <Textarea
              value={row.description}
              disabled={creating}
              onChange={(e) => onChange(e.target.value)}
              className="min-h-40 bg-surface text-[13px] leading-relaxed"
            />
            <span className="text-[11px] text-cream-faint tabular-nums">{words} думи</span>
          </>
        ) : (
          <div className="flex flex-col items-start gap-3 rounded-md border border-dashed border-line bg-surface/60 px-4 py-5">
            <p className="text-[12px] text-cream-muted">
              AI ще напише описание на български от името и категорията. Прегледай и редактирай, преди да създадеш.
            </p>
            {row.status === "error" && row.error ? (
              <p className="text-[12px] text-danger">⚠ {row.error}</p>
            ) : null}
            <Button variant="primary" size="sm" onClick={onGenerate}>
              <Icons.wand className="size-3.5" /> Генерирай описание
            </Button>
          </div>
        )}
      </div>

      {/* Images — Valentin's 3-slide pipeline, generated + reviewed in-app */}
      <ImagesPanel row={row} onGenerate={onGenerateImages} />

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {row.status === "error" && hasDesc && row.error ? (
          <p className="text-[12px] text-danger">⚠ {row.error}</p>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
            Затвори
          </Button>
          <Button variant="primary" size="sm" onClick={onConfirm} disabled={busy || !hasDesc}>
            {creating ? <Icons.loader className="size-3.5 animate-spin" /> : <Icons.packagePlus className="size-3.5" />}
            Потвърди и създай
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Images — Valentin's 3-slide pipeline (source → clean+reflection / logo / scene)
--------------------------------------------------------------------------- */
const IMAGE_STEPS: Array<{ key: "source" | "slide1" | "slide3" | "slide2"; label: string }> = [
  { key: "source", label: "Източник" },
  { key: "slide1", label: "Основна снимка" },
  { key: "slide3", label: "Сцена" },
  { key: "slide2", label: "Лого" },
];

function ImagesPanel({
  row,
  onGenerate,
}: {
  row: ReviewRow;
  onGenerate: (opts?: { sourceUrl?: string }) => void;
}) {
  const img = row.images;
  const running = img?.status === "running";
  const ready = img?.status === "ready";
  const errored = img?.status === "error";
  const [manual, setManual] = React.useState(img?.manualSource ?? "");
  const lowConfidence = !!img && img.confidence != null && img.confidence < 0.5;

  const trigger = () => onGenerate(manual.trim() ? { sourceUrl: manual.trim() } : undefined);

  return (
    <div className="space-y-3 rounded-md border border-line bg-surface/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.12em] text-brass">
          <Icons.image className="size-3.5" /> Снимки · 3 слайда
        </div>
        {(ready || errored) && !running ? (
          <button
            type="button"
            onClick={trigger}
            className="flex items-center gap-1 text-[11px] text-cream-faint transition-colors hover:text-brass"
          >
            <Icons.refresh className="size-3" /> Генерирай наново
          </button>
        ) : null}
      </div>

      {/* Idle — first run */}
      {!img ? (
        <div className="space-y-2.5">
          <p className="text-[12px] leading-relaxed text-cream-muted">
            AI намира снимка по името, премахва фона и водните знаци и прави 3 слайда: основна с отражение, сцена и
            лого. Снимките остават тук за преглед, нищо не отива на сайта без одобрение.
          </p>
          <SourceRow manual={manual} setManual={setManual} onTrigger={trigger} primary />
        </div>
      ) : null}

      {/* Running — step checklist */}
      {running ? <StepChecklist steps={img.steps} /> : null}

      {/* Ready / errored — thumbnails + retry */}
      {ready || errored ? (
        <div className="space-y-3">
          {lowConfidence ? (
            <p className="flex items-start gap-1.5 text-[12px] text-warning">
              <span>⚠</span>
              <span>
                Възможно несъответствие на снимката (ниска увереност
                {img?.confidence != null ? ` · ${Math.round(img.confidence * 100)}%` : ""}). Провери преди одобрение.
              </span>
            </p>
          ) : null}
          <div className="grid grid-cols-3 gap-2">
            <SlideThumb label="Основна" url={img?.slide1} />
            <SlideThumb label="Сцена" url={img?.slide3} />
            <SlideThumb label="Лого" url={img?.slide2} skipNote="нужен Brandfetch ключ" />
          </div>
          {errored && img?.error ? <p className="text-[12px] text-danger">⚠ {img.error}</p> : null}
          {img?.warnings?.length ? (
            <p className="text-[11px] leading-snug text-cream-faint">{img.warnings.join(" · ")}</p>
          ) : null}
          <SourceRow manual={manual} setManual={setManual} onTrigger={trigger} />
        </div>
      ) : null}
    </div>
  );
}

function SourceRow({
  manual,
  setManual,
  onTrigger,
  primary,
}: {
  manual: string;
  setManual: (v: string) => void;
  onTrigger: () => void;
  primary?: boolean;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <input
        type="url"
        value={manual}
        placeholder="Връзка към снимка (по избор)"
        onChange={(e) => setManual(e.target.value)}
        className="flex-1 rounded-md border border-line bg-surface px-2.5 py-1.5 text-[12px] text-cream placeholder:text-cream-faint focus:border-brass focus:outline-none"
      />
      <Button variant={primary ? "primary" : "secondary"} size="sm" onClick={onTrigger}>
        <Icons.wand className="size-3.5" /> {primary ? "Генерирай снимки" : "Опитай пак"}
      </Button>
    </div>
  );
}

function StepChecklist({ steps }: { steps?: RowImages["steps"] }) {
  return (
    <ul className="space-y-1.5">
      {IMAGE_STEPS.map(({ key, label }) => {
        const st = steps?.[key];
        return (
          <li key={key} className="flex items-center gap-2 text-[12px]">
            <StepIcon status={st} />
            <span
              className={cn(
                st === "ok"
                  ? "text-cream"
                  : st === "error"
                    ? "text-danger"
                    : st === "skip"
                      ? "text-cream-faint"
                      : st === "start"
                        ? "text-cream-muted"
                        : "text-cream-faint",
              )}
            >
              {label}
              {st === "skip" ? " · пропуснат" : ""}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function StepIcon({ status }: { status?: "start" | "ok" | "skip" | "error" }) {
  if (status === "start") return <Icons.loader className="size-3.5 animate-spin text-brass" />;
  if (status === "ok") return <Icons.check className="size-3.5 text-success" />;
  if (status === "error") return <span className="grid size-3.5 place-items-center text-[11px] text-danger">⚠</span>;
  if (status === "skip") return <span className="grid size-3.5 place-items-center text-cream-faint">—</span>;
  return <span className="grid size-3.5 place-items-center text-cream-faint/50">·</span>;
}

function SlideThumb({ label, url, skipNote }: { label: string; url?: string; skipNote?: string }) {
  return (
    <div className="space-y-1">
      <a
        href={url || undefined}
        target="_blank"
        rel="noreferrer"
        className={cn(
          "block aspect-square w-full overflow-hidden rounded-md border border-line bg-surface",
          !url && "pointer-events-none",
        )}
      >
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={label} className="h-full w-full object-contain" />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-1 text-center">
            <Icons.image className="size-5 text-cream-faint/40" />
            {skipNote ? <span className="text-[9px] leading-tight text-cream-faint">{skipNote}</span> : null}
          </div>
        )}
      </a>
      <p className="text-center text-[10px] text-cream-faint">{label}</p>
    </div>
  );
}
