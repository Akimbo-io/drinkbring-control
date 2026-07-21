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
import { resolveCategoryId, applyCategoryNamePrefix } from "@/lib/category-map";
import type { CcCategory } from "@/lib/cloudcart";
import type { DuplicateMatch } from "@/lib/catalog-dedup";
import { CategorySelect } from "@/components/catalog/category-select";
import {
  readStored,
  saveState,
  clearReview,
  type ReviewRow,
  type ReviewState,
  type RowStatus,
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
  maxLength,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  type?: "text" | "number";
  align?: "left" | "right";
  placeholder?: string;
  disabled?: boolean;
  maxLength?: number;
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
      maxLength={maxLength}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        "w-full rounded-md border border-line/40 bg-surface-2/30 px-2 py-1.5 text-[13px] text-cream sm:border-transparent sm:bg-transparent",
        "transition-colors placeholder:text-cream-faint",
        "hover:border-line hover:bg-surface-2",
        "focus:border-brass focus:bg-surface focus:outline-none",
        "disabled:cursor-default disabled:opacity-100 disabled:border-transparent disabled:bg-transparent disabled:hover:border-transparent disabled:hover:bg-transparent",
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
  // Row awaiting a "create anyway?" confirm because it looks like a duplicate.
  const [dupConfirmId, setDupConfirmId] = React.useState<string | null>(null);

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
        rows: stored.rows.map((r, i) => {
          const categoryId = resolveCategoryId(r.category, r.country, r.name);
          // Live-catalog naming convention: lead with the Bulgarian type word
          // („Водка Beluga“, „Бяло вино Manzanos“). Applied once here so the
          // reviewer sees exactly the name that will be created; still editable.
          const catName = categories.find((c) => c.id === categoryId)?.name;
          return {
            id: `r${i}`,
            name: applyCategoryNamePrefix(r.name, catName),
            sku: r.sku,
            category: r.category,
            categoryId,
            price: r.price,
            specs: r.specs,
            duplicate: r.duplicate ?? null,
            alternatives: r.alternatives ?? [],
            status: "pending" as const,
            description: "",
            subheading: "",
          };
        }),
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
    // `categories` is intentionally NOT a dependency: it's a mount-stable server
    // prop, and re-running this one-time init would wipe the operator's edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  // Merge a few image slots into a row without clobbering ones already filled.
  const patchSlots = React.useCallback(
    (id: string, slots: Partial<Record<"clean" | "scene" | "brand", string>>) => {
      setState((prev) =>
        prev
          ? {
              ...prev,
              rows: prev.rows.map((r) =>
                r.id === id ? { ...r, imageSlots: { ...r.imageSlots, ...slots } } : r,
              ),
            }
          : prev,
      );
    },
    [],
  );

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

  /* --- edit the description by hand --- */
  // The description is always editable: you can write it from scratch, or let AI
  // draft one and tweak it. A manual edit on a still-"pending" row promotes it to
  // "review" once there's text (same status the AI path sets), and back to
  // "pending" if cleared, so the badge reflects "ready to create". Other states
  // (describing / creating / error) are left untouched.
  const editDescription = React.useCallback(
    (id: string, v: string) => {
      const row = getRow(id);
      const patch: Partial<ReviewRow> = { description: v };
      if (row?.status === "pending" && v.trim()) patch.status = "review";
      else if (row?.status === "review" && !v.trim()) patch.status = "pending";
      patchRow(id, patch);
    },
    [getRow, patchRow],
  );

  // The subheading is a companion field — editing it never changes the row
  // status (only description text drives pending ↔ review).
  const editSubheading = React.useCallback(
    (id: string, v: string) => patchRow(id, { subheading: v }),
    [patchRow],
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
            product: { name: row.name, sku: row.sku, category: row.category, specs: row.specs ?? null },
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          description?: string;
          subheading?: string | null;
          error?: string;
        };
        if (!res.ok || !data.description) throw new Error(data.error || `HTTP ${res.status}`);
        patchRow(id, {
          status: "review",
          description: data.description,
          // Regenerating overwrites a hand-typed subheading too — the pair is
          // written together, and the field stays editable afterwards.
          subheading: data.subheading ?? "",
        });
      } catch (e) {
        patchRow(id, { status: "error", error: (e as Error).message });
      }
    },
    [getRow, patchRow],
  );

  /* --- generate images progressively: fast slides (clean + brand) first, then
         the slow AI scene against the SAME source, so finished slides render
         while the scene is still going. --- */
  const startImages = React.useCallback(
    async (id: string, manualSource?: string) => {
      const row = getRow(id);
      if (!row) return;
      const product = { name: row.name, sku: row.sku, category: row.category };
      const productId = row.productId ?? null;
      // A pasted source URL skips the DuckDuckGo auto-search (which is blocked
      // from datacenter IPs, so it never finds anything on Vercel) and feeds the
      // photo straight to the pipeline. Locally the auto-search works, so the
      // box is optional there.
      const manualRef = manualSource?.trim() || undefined;
      patchRow(id, {
        imageStatus: "generating",
        imageError: undefined,
        imageSlots: {},
        imageUrls: undefined,
      });

      type GenResp = {
        ok?: boolean;
        slides?: Partial<Record<"clean" | "scene" | "brand", string>>;
        warnings?: string[];
        sourceImage?: string;
        refUsed?: string;
        error?: string;
        /** Async scene fields (mode "scene-submit" / "scene-poll"). */
        taskId?: string;
        status?: "pending" | "ready";
        url?: string;
      };
      const call = async (payload: Record<string, unknown>): Promise<GenResp> => {
        const res = await fetch("/api/catalog/generate-images", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = (await res.json().catch(() => ({}))) as GenResp;
        if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
      };

      try {
        // Call A — fast slides; returns the shared source ref. A pasted URL is
        // passed as sourceRef so the pipeline uses it instead of searching.
        const a = await call({
          product,
          productId,
          slides: ["clean", "brand"],
          ...(manualRef ? { sourceRef: manualRef } : {}),
        });
        patchSlots(id, a.slides ?? {});
        patchRow(id, { imageSource: a.sourceImage });

        // Scene — one synchronous gpt-image-2 render (~60-90s) against the SAME
        // source A found, so the bottle stays consistent. It fits inside a single
        // request now, so there's no submit/poll dance and no timeout window to
        // lose (the old kie async path is gone from here).
        try {
          const b = await call({ product, productId, slides: ["scene"], sourceRef: a.refUsed });
          patchSlots(id, b.slides ?? {});
          const warn = [...(a.warnings ?? []), ...(b.warnings ?? [])];
          patchRow(id, { imageStatus: "ready", imageError: warn.length ? warn.join(" · ") : undefined });
        } catch (e) {
          // Fast slides are in; only the scene failed — keep them, flag the scene.
          patchRow(id, { imageStatus: "ready", imageError: `сцена: ${(e as Error).message}` });
        }
      } catch (e) {
        patchRow(id, { imageStatus: "error", imageError: (e as Error).message });
      }
    },
    [getRow, patchRow, patchSlots],
  );

  /* --- confirm (create product + variant) --- */
  const confirmCreate = React.useCallback(
    async (id: string) => {
      const row = getRow(id);
      if (!row) return;
      patchRow(id, { status: "creating", error: undefined });
      // Generated slides to attach as product photos: clean (→ main), scene,
      // brand. Fall back to the legacy flat urls array for older rows.
      const slots = row.imageSlots ?? {};
      let images = [slots.clean, slots.scene, slots.brand].filter(
        (u): u is string => typeof u === "string" && u.length > 0,
      );
      if (images.length === 0 && Array.isArray(row.imageUrls)) {
        images = row.imageUrls.filter((u): u is string => typeof u === "string" && u.length > 0);
      }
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
              subheading: row.subheading || null,
              images,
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
        setDupConfirmId((cur) => (cur === id ? null : cur));
        collapse(id); // done — fold the panel away, row goes green
      } catch (e) {
        patchRow(id, { status: "error", error: (e as Error).message });
      }
    },
    [getRow, patchRow, collapse],
  );

  /* --- create, with a gentle guard on likely-duplicate rows --- */
  // First click on a row that looks like it already exists asks for confirmation
  // (sets dupConfirmId); the confirm button then creates. Rows with no likely
  // match create straight away. Never hard-blocks.
  const requestCreate = React.useCallback(
    (id: string) => {
      const row = getRow(id);
      if (row?.duplicate?.tier === "likely" && dupConfirmId !== id) {
        setDupConfirmId(id);
        return;
      }
      setDupConfirmId(null);
      confirmCreate(id);
    },
    [getRow, dupConfirmId, confirmCreate],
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
  const possibleDup = state.rows.filter((r) => r.duplicate && r.status !== "created").length;

  return (
    <div className="space-y-5">
      {/* Summary strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line card-varnish px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Stat label="Общо" value={total} />
          <Stat label="Одобрени" value={created} tone="success" />
          <Stat label="Остават" value={remaining} tone={remaining ? "brass" : "muted"} />
          {errored ? <Stat label="Грешки" value={errored} tone="danger" /> : null}
          {possibleDup ? <Stat label="Възм. дубликати" value={possibleDup} tone="warning" /> : null}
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
          <THead className="bg-surface/95 backdrop-blur">
            <Tr className="hover:bg-transparent">
              <Th className="hidden w-10 text-center text-cream-faint sm:table-cell">#</Th>
              <Th className="min-w-0 break-words md:min-w-[16rem]">Наименование</Th>
              <Th className="w-28 hidden sm:table-cell">Код</Th>
              <Th className="w-56 hidden md:table-cell">Категория</Th>
              <Th className="w-20 text-right md:w-28">Цена</Th>
              <Th className="text-center md:w-32">Статус</Th>
              <Th className="text-right md:w-40">Действие</Th>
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
                    <Td className="hidden text-center tabular-nums text-cream-faint sm:table-cell">{i + 1}</Td>

                    {/* Name */}
                    <Td>
                      {done ? (
                        <span className="block px-2 py-1.5 text-[13px] font-medium text-cream line-clamp-1">{row.name}</span>
                      ) : (
                        <div className="space-y-1">
                          <CellInput value={row.name} disabled={!editable} onChange={(v) => patchRow(row.id, { name: v })} />
                          {row.duplicate ? (
                            <div>
                              <span
                                className={cn(
                                  "ml-2 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium",
                                  row.duplicate.tier === "likely"
                                    ? "bg-warning/15 text-warning"
                                    : "bg-surface-2 text-cream-faint",
                                )}
                                title={`Прилича на: ${row.duplicate.name} (${row.duplicate.confidence.toFixed(2)})`}
                              >
                                {row.duplicate.tier === "likely" ? (
                                  <>
                                    <Icons.alert className="size-3 shrink-0" /> Възможен дубликат
                                  </>
                                ) : (
                                  "Прилича на съществуващ"
                                )}
                              </span>
                              <span className="ml-2 mt-0.5 line-clamp-1 text-[10px] text-cream-faint md:hidden">
                                {row.duplicate.name}
                              </span>
                            </div>
                          ) : null}
                        </div>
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

                    {/* Price */}
                    <Td className="text-right">
                      {done ? (
                        <span className="block px-2 py-1.5 text-[13px] mono-num text-cream">{eur(row.price)}</span>
                      ) : (
                        <CellInput
                          type="number"
                          align="right"
                          placeholder="—"
                          disabled={!editable}
                          value={row.price == null ? "" : String(row.price)}
                          onChange={(v) => patchRow(row.id, { price: v === "" ? null : Number(v) })}
                        />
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
                        <div className="sticky left-0 max-w-[calc(100vw-2rem-2px)] sm:max-w-[calc(100vw-3rem-2px)] md:static md:max-w-none">
                          <ProductPanel
                            row={row}
                            categories={categories}
                            onPatch={(patch) => patchRow(row.id, patch)}
                            onGenerate={() => startApprove(row.id)}
                            onGenerateImages={(src?: string) => startImages(row.id, src)}
                            onChange={(v) => editDescription(row.id, v)}
                            onSubheadingChange={(v) => editSubheading(row.id, v)}
                            onConfirm={() => requestCreate(row.id)}
                            awaitingDupConfirm={dupConfirmId === row.id}
                            onCancelDupConfirm={() => setDupConfirmId(null)}
                            onClose={() => collapse(row.id)}
                          />
                        </div>
                      </Td>
                    </Tr>
                  ) : null}

                  {done && row.warn ? (
                    <Tr className="hover:bg-transparent">
                      <Td colSpan={7} className="bg-warning/5 py-2">
                        <p className="flex items-start gap-1.5 px-2 text-[12px] text-warning">
                          <Icons.alert className="mt-px size-3.5 shrink-0" /> {row.warn}
                        </p>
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
        Продуктите се създават като <strong className="text-cream-muted">чернови</strong> (скрити в магазина). Валентин
        добавя снимки и публикува от CloudCart. Редактирай тук, преди да одобриш. Нищо не се изпраща, докато не натиснеш
        „Потвърди и създай“.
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
    <div className="flex items-center justify-end gap-2 lg:gap-1">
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
          className="-m-1.5 grid size-10 shrink-0 place-items-center rounded-md text-cream-faint transition-colors hover:bg-danger/10 hover:text-danger lg:m-0 lg:size-auto lg:p-1.5"
        >
          <Icons.trash className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

// Long sheet labels shortened for the compact specs strip.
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

/* ---------------------------------------------------------------------------
   Panel building blocks
--------------------------------------------------------------------------- */
/** One uppercase section heading, so every block in the panel opens the same way. */
function SectionLabel({
  icon: Icon,
  children,
  tone = "muted",
}: {
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  tone?: "muted" | "brass";
}) {
  return (
    <span
      className={cn(
        "flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.12em]",
        tone === "brass" ? "text-brass" : "text-cream-muted",
      )}
    >
      <Icon className="size-3.5" /> {children}
    </span>
  );
}

/** Editable field that reads like the storefront text it will become: a quiet
 *  well at rest, a real input on hover/focus. 16px on mobile (iOS auto-zoom). */
const FIELD_BASE =
  "w-full rounded-lg border border-line/70 bg-surface-2/40 px-3 py-2 text-cream transition-colors " +
  "placeholder:text-cream-faint hover:border-line-strong hover:bg-surface-2/70 " +
  "focus:border-brass focus:bg-ink-2 focus:outline-none " +
  "disabled:cursor-not-allowed disabled:opacity-60";

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-cream-faint">
          {label}
        </span>
        {hint ? <span className="text-[10.5px] text-cream-faint/80">{hint}</span> : null}
      </span>
      {children}
    </label>
  );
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

function ProductPanel({
  row,
  categories,
  onPatch,
  onGenerate,
  onGenerateImages,
  onChange,
  onSubheadingChange,
  onConfirm,
  awaitingDupConfirm,
  onCancelDupConfirm,
  onClose,
}: {
  row: ReviewRow;
  categories: CcCategory[];
  onPatch: (patch: Partial<ReviewRow>) => void;
  onGenerate: () => void;
  onGenerateImages: (manualSource?: string) => void;
  onChange: (v: string) => void;
  onSubheadingChange: (v: string) => void;
  onConfirm: () => void;
  /** True once the reviewer clicked "create" on a likely-duplicate row, so the
   *  action area shows a "create anyway?" confirm instead of the normal button. */
  awaitingDupConfirm: boolean;
  onCancelDupConfirm: () => void;
  onClose: () => void;
}) {
  const describing = row.status === "describing";
  const creating = row.status === "creating";
  const busy = describing || creating;
  const hasDesc = row.description.trim().length > 0;
  const words = hasDesc ? row.description.trim().split(/\s+/).length : 0;

  return (
    <div className="space-y-4 px-3 py-4 sm:px-4">
      {/* Sheet facts (region, grape, vintage, volume, ABV) — read-only, the exact
          data the description AI is handed. Shown only when the sheet had them. */}
      {row.specs ? <SpecsCard specs={row.specs} /> : null}

      {/* Possible duplicate — an existing product this row looks like. */}
      {row.duplicate ? (
        <DuplicateCallout dup={row.duplicate} alternatives={row.alternatives} offerPrice={row.price} />
      ) : null}

      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_21rem]">
        {/* The three fields the shop actually shows, in the order it shows them:
            title, subheading, description. Always visible, always editable —
            AI fills the last two, the operator can overwrite any of them. */}
        <section className="rounded-xl border border-line bg-surface p-3.5 sm:p-4">
          <header className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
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
          </header>

          <div className="space-y-3.5">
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
                  className={cn(FIELD_BASE, "min-h-40 leading-relaxed sm:text-[13.5px]")}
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
          </div>

          {/* Код + категория, чиито колони в таблицата са скрити на тесни екрани. */}
          <div className="mt-4 space-y-3 border-t border-line pt-4 md:hidden">
            {/* Код has its own column from sm up; категория only from md up. */}
            <div className="sm:hidden">
              <Field label="Код">
                <CellInput
                  value={row.sku ?? ""}
                  placeholder="—"
                  disabled={busy}
                  onChange={(v) => onPatch({ sku: v || null })}
                  className="sm:border-line/70 sm:bg-surface-2/40"
                />
              </Field>
            </div>
            <Field label="Категория">
              <CategorySelect
                categories={categories}
                value={row.categoryId}
                disabled={busy}
                onChange={(id) => onPatch({ categoryId: id })}
              />
            </Field>
          </div>
        </section>

        {/* Images — 3-slide pipeline (clean white + AI scene + label close-up).
            Source ref photo is found via image search, then Valentin's prompts
            run on top. Takes ~1–3 minutes; the row keeps working. */}
        <ImagePanel row={row} onGenerate={onGenerateImages} />
      </div>

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3.5">
        {row.status === "error" && hasDesc && row.error ? (
          <p className="flex items-start gap-1.5 text-[12px] text-danger">
            <Icons.alert className="mt-px size-3.5 shrink-0" /> {row.error}
          </p>
        ) : awaitingDupConfirm && row.duplicate ? (
          <p className="text-[12px] text-warning">
            Изглежда, че вече съществува: „{row.duplicate.name}“. Създай нов въпреки това?
          </p>
        ) : !hasDesc ? (
          <span className="text-[11.5px] text-cream-faint">
            Описанието е задължително, преди да създадеш продукта.
          </span>
        ) : (
          <span />
        )}
        {awaitingDupConfirm ? (
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onCancelDupConfirm} disabled={busy}>
              Отказ
            </Button>
            <Button variant="danger" size="sm" onClick={onConfirm} disabled={busy || !hasDesc}>
              {creating ? <Icons.loader className="size-3.5 animate-spin" /> : <Icons.packagePlus className="size-3.5" />}
              Създай въпреки това
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
              Затвори
            </Button>
            <Button variant="primary" size="sm" onClick={onConfirm} disabled={busy || !hasDesc}>
              {creating ? <Icons.loader className="size-3.5 animate-spin" /> : <Icons.packagePlus className="size-3.5" />}
              Потвърди и създай
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Possible-duplicate callout
--------------------------------------------------------------------------- */
function DuplicateCallout({
  dup,
  alternatives,
  offerPrice,
}: {
  dup: DuplicateMatch;
  alternatives?: DuplicateMatch[];
  offerPrice: number | null;
}) {
  const likely = dup.tier === "likely";
  // % the offer price sits above/below the price we already list. A wide gap is
  // the tell-tale of a false positive (e.g. a €12 wine matched to a €40 bottle).
  const delta =
    offerPrice != null && dup.price != null && dup.price !== 0
      ? Math.round(((offerPrice - dup.price) / dup.price) * 100)
      : null;
  const pct = Math.round(dup.confidence * 100);

  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-xl border px-3.5 py-3",
        likely ? "border-warning/40 bg-warning/5" : "border-line bg-surface",
      )}
    >
      <div
        className={cn(
          "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full",
          likely ? "bg-warning/15 text-warning" : "bg-surface-2 text-cream-faint",
        )}
      >
        {likely ? <Icons.alert className="size-3.5" /> : <Icons.search className="size-3.5" />}
      </div>

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn("text-[12px] font-semibold", likely ? "text-warning" : "text-cream-muted")}>
            {likely ? "Възможно вече съществува в магазина" : "Прилича на съществуващ продукт"}
          </span>
          <span
            className={cn(
              "mono-num rounded-full px-2 py-px text-[10.5px] font-medium",
              likely ? "bg-warning/15 text-warning" : "bg-surface-2 text-cream-faint",
            )}
          >
            {pct}% сходство
          </span>
        </div>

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
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Per-row image-generation panel
--------------------------------------------------------------------------- */
const IMAGE_SLOTS: {
  key: "clean" | "scene" | "brand";
  label: string;
  /** One-word "what you'll get", so the tiles need no paragraph beside them. */
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { key: "clean", label: "Студио", hint: "бял фон", icon: Icons.wine },
  { key: "scene", label: "Сцена", hint: "AI обстановка", icon: Icons.image },
  { key: "brand", label: "Марка", hint: "етикет", icon: Icons.stamp },
];

function ImagePanel({
  row,
  onGenerate,
}: {
  row: ReviewRow;
  onGenerate: (manualSource?: string) => void;
}) {
  const status = row.imageStatus ?? "idle";
  // Optional pasted source. Empty = auto-search (works locally; blocked in the
  // cloud, where pasting a link is the way to generate).
  const [manual, setManual] = React.useState("");
  const go = () => onGenerate(manual.trim() || undefined);
  // Prefer the progressive slots; fall back to the old flat urls array (rows
  // generated before per-slot tracking) by its [clean, scene, brand] order.
  const slots =
    row.imageSlots && Object.keys(row.imageSlots).length
      ? row.imageSlots
      : row.imageUrls?.length
        ? { clean: row.imageUrls[0], scene: row.imageUrls[1], brand: row.imageUrls[2] }
        : {};
  const generating = status === "generating";
  const started = generating || status === "ready" || Object.keys(slots).length > 0;

  return (
    <section className="rounded-xl border border-line bg-surface p-3.5 sm:p-4 md:self-start">
      <header className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
        <SectionLabel icon={Icons.image}>Снимки</SectionLabel>
        {status === "ready" ? (
          <button
            type="button"
            onClick={go}
            className="-mx-2 -my-2 flex items-center gap-1.5 rounded px-2 py-2 text-[11px] text-cream-faint transition-colors hover:text-brass"
          >
            <Icons.refresh className="size-3" /> Регенерирай
          </button>
        ) : null}
      </header>

      {/* The three slides are always visible — a numbered empty slot reads as
          "this is what you'll get", replacing a paragraph of explanation. */}
      <div className="grid grid-cols-3 gap-2">
        {IMAGE_SLOTS.map((s, i) => {
          const u = slots[s.key];
          return (
            <div key={s.key} className="min-w-0 space-y-1.5">
              {u ? (
                <a
                  href={u}
                  target="_blank"
                  rel="noreferrer"
                  title={`${s.label} — виж в нов прозорец`}
                  className="group relative block aspect-square overflow-hidden rounded-lg border border-line bg-surface-2/40 transition-colors hover:border-brass"
                >
                  {/* Remote Storage URLs — plain <img> avoids Next/Image domain config. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={u} alt={s.label} className="size-full object-cover" />
                  <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-ink/75 py-1 text-[10px] text-cream opacity-0 transition-opacity group-hover:opacity-100">
                    <Icons.external className="size-3" /> Виж
                  </span>
                </a>
              ) : (
                <div
                  className={cn(
                    "flex aspect-square w-full flex-col items-center justify-center gap-1.5 rounded-lg border bg-surface-2/30",
                    generating ? "border-line" : "border-dashed border-line-strong",
                  )}
                >
                  {generating ? (
                    <Icons.loader className="size-5 animate-spin text-brass" />
                  ) : (
                    <>
                      <s.icon className="size-5 text-cream-faint/70" />
                      <span className="text-[9.5px] uppercase tracking-[0.1em] text-cream-faint/70">
                        празно
                      </span>
                    </>
                  )}
                </div>
              )}
              <div className="text-center leading-tight">
                <div className="truncate text-[10.5px] font-medium uppercase tracking-[0.08em] text-cream-muted">
                  <span className="mono-num text-brass">{i + 1}</span> {s.label}
                </div>
                <div className="truncate text-[9.5px] text-cream-faint" title={s.hint}>
                  {s.hint}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {!started ? (
        <div className="mt-3.5 space-y-2.5 border-t border-line pt-3.5">
          <Field label="Връзка към снимка" hint="по избор">
            <input
              type="url"
              inputMode="url"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              placeholder="https://…"
              className={cn(FIELD_BASE, "text-base sm:text-[12px]")}
            />
          </Field>
          <Button variant="secondary" size="sm" className="w-full" onClick={go}>
            <Icons.sparkles className="size-3.5" /> Генерирай снимките
          </Button>
          {status === "error" && row.imageError ? (
            <p className="flex items-start gap-1.5 text-[11.5px] text-danger">
              <Icons.alert className="mt-px size-3 shrink-0" /> {row.imageError}
            </p>
          ) : null}
          <p className="text-[10.5px] leading-snug text-cream-faint">
            Студио и Марка излизат веднага, Сцена (AI) отнема ~1 мин. Без връзка снимката се търси по име (работи локално).
          </p>
        </div>
      ) : (
        <div className="mt-3 space-y-1.5">
          {status === "ready" && row.imageError ? (
            <p className="flex items-start gap-1.5 text-[10.5px] text-warning">
              <Icons.alert className="mt-px size-3 shrink-0" /> {row.imageError}
            </p>
          ) : null}
          <p className="flex items-start gap-1.5 text-[10.5px] leading-snug text-cream-faint">
            {generating ? (
              <>
                <Icons.loader className="mt-px size-3 shrink-0 animate-spin text-brass" />
                Студио и Марка са готови. Сцената (AI) се генерира, обикновено 1 до 3 минути.
              </>
            ) : (
              <>
                <Icons.check className="mt-px size-3 shrink-0 text-success" />
                Готово. Кликни върху снимка, за да я видиш голяма.
              </>
            )}
          </p>
        </div>
      )}
    </section>
  );
}
