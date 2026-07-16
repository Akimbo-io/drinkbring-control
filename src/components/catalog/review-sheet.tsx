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
            brand: r.brand,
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
      // Resolved CloudCart category NAME — a relevance hint for ranking the
      // same-brand siblings that get cross-linked (same-category preferred).
      const categoryName = categories.find((c) => c.id === row.categoryId)?.name ?? null;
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
              categoryName,
              brand: row.brand ?? null,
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
          linked?: number;
          error?: string;
        };
        if (!res.ok || !data.productId) throw new Error(data.error || `HTTP ${res.status}`);
        patchRow(id, {
          status: "created",
          productId: data.productId,
          warn: data.warn,
          linked: data.linked ?? 0,
          error: undefined,
        });
        setDupConfirmId((cur) => (cur === id ? null : cur));
        collapse(id); // done — fold the panel away, row goes green
      } catch (e) {
        patchRow(id, { status: "error", error: (e as Error).message });
      }
    },
    [getRow, patchRow, collapse, categories],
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

                  {done && (row.linked ?? 0) > 0 ? (
                    <Tr className="hover:bg-transparent">
                      <Td colSpan={7} className="bg-success/5 py-2">
                        <p className="flex items-start gap-1.5 px-2 text-[12px] text-success">
                          <Icons.link className="mt-px size-3.5 shrink-0" /> Свързани{" "}
                          {row.linked} продукта от същата марка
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
  // AI-first: until there's text the description area is a "generate" invitation,
  // not an empty textarea. Writing by hand stays available as a secondary path;
  // once the editor is open it latches open (clearing the text mid-edit must not
  // collapse it back to the invitation).
  const [handMode, setHandMode] = React.useState(false);
  const showEditor = handMode || hasDesc;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 px-4 py-4 md:grid-cols-[1fr_15rem]">
      {/* Sheet facts (region, grape, vintage, volume, ABV) — read-only, the exact
          data the description AI is handed. Shown only when the sheet had them. */}
      {row.specs ? (
        <div className="space-y-1.5 md:col-span-2">
          <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.12em] text-cream-faint">
            <Icons.sheet className="size-3.5" /> Данни от офертата
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line bg-surface/50 px-3 py-2 text-[12px]">
            {parseSpecs(row.specs).map(([label, value]) => (
              <span key={label || value} className="inline-flex items-baseline gap-1">
                {label ? <span className="text-cream-faint">{SHORT_SPEC_LABEL[label] ?? label}</span> : null}
                <span className="text-cream">{value}</span>
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {/* Possible duplicate — an existing product this row looks like. */}
      {row.duplicate ? (
        <DuplicateCallout dup={row.duplicate} alternatives={row.alternatives} offerPrice={row.price} />
      ) : null}

      {/* Код + категория, чиито колони в таблицата са скрити на тесни екрани. */}
      <div className="space-y-3 md:hidden">
        <label className="block space-y-1 sm:hidden">
          <span className="text-[11px] uppercase tracking-[0.12em] text-cream-faint">Код</span>
          <CellInput
            value={row.sku ?? ""}
            placeholder="—"
            disabled={busy}
            onChange={(v) => onPatch({ sku: v || null })}
          />
        </label>
        <div className="space-y-1">
          <span className="block text-[11px] uppercase tracking-[0.12em] text-cream-faint">Категория</span>
          <CategorySelect
            categories={categories}
            value={row.categoryId}
            disabled={busy}
            onChange={(id) => onPatch({ categoryId: id })}
          />
        </div>
      </div>

      {/* AI description */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.12em] text-brass">
            <Icons.sparkles className="size-3.5" /> Описание
          </div>
          {hasDesc && !busy ? (
            <button
              type="button"
              onClick={onGenerate}
              className="-mx-2 -my-2.5 flex items-center gap-1 px-2 py-2.5 text-[11px] text-cream-faint transition-colors hover:text-brass"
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
        ) : showEditor ? (
          <>
            {/* Subheading — the line CloudCart shows under the product title.
                Shop convention: category word + Cyrillic name + volume + ABV. */}
            <label className="block space-y-1">
              <span className="text-[11px] uppercase tracking-[0.12em] text-cream-faint">
                Подзаглавие
              </span>
              <CellInput
                value={row.subheading ?? ""}
                placeholder="напр. Уиски Аберлор 10 г. 700 мл 40%"
                disabled={creating}
                maxLength={120}
                onChange={onSubheadingChange}
              />
            </label>
            {/* Editable draft: tweak the AI text or write over it. */}
            <Textarea
              value={row.description}
              disabled={creating}
              autoFocus={handMode && !hasDesc}
              onChange={(e) => {
                setHandMode(true);
                onChange(e.target.value);
              }}
              placeholder="Напиши описанието тук…"
              className="min-h-40 bg-surface text-[13px] leading-relaxed"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              {hasDesc ? (
                <span className="text-[11px] text-cream-faint tabular-nums">{words} думи</span>
              ) : (
                <span className="text-[11px] text-cream-faint">Празно е. Пиши, или остави AI да го напише.</span>
              )}
              {!hasDesc ? (
                <Button variant="secondary" size="sm" onClick={onGenerate} disabled={creating}>
                  <Icons.wand className="size-3.5" /> Генерирай с AI
                </Button>
              ) : null}
            </div>
          </>
        ) : (
          <div className="flex min-h-40 flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-brass/35 bg-brass/[0.03] px-4 py-6 text-center">
            <div className="flex size-9 items-center justify-center rounded-full bg-brass/10">
              <Icons.wand className="size-4 text-brass" />
            </div>
            <p className="max-w-sm text-[12.5px] leading-relaxed text-cream-muted">
              AI пише описанието от данните в офертата. Прегледай го, редактирай ако трябва, и одобри.
            </p>
            <Button variant="primary" size="sm" onClick={onGenerate} disabled={creating}>
              <Icons.sparkles className="size-3.5" /> Генерирай описание
            </Button>
            <button
              type="button"
              onClick={() => setHandMode(true)}
              className="-m-2 p-2 text-[11px] text-cream-faint underline-offset-2 transition-colors hover:text-brass hover:underline"
            >
              или напиши на ръка
            </button>
          </div>
        )}
        {row.status === "error" && !hasDesc && row.error && !describing ? (
          <p className="flex items-start gap-1.5 text-[12px] text-danger">
            <Icons.alert className="mt-px size-3.5 shrink-0" /> {row.error}
          </p>
        ) : null}
      </div>

      {/* Images — 3-slide kie.ai pipeline (clean white + lifestyle + close-up).
          Source ref photo is found via DDG image search, then Valentin's
          prompts run on top. Takes ~1–3 minutes; the row keeps working. */}
      <ImagePanel row={row} onGenerate={onGenerateImages} />

      {/* Related products that will be auto-linked on create (same brand).
          Read-only preview — mirrors exactly what the create step links. */}
      <RelatedPreview
        row={row}
        categoryName={categories.find((c) => c.id === row.categoryId)?.name ?? null}
      />

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 md:col-span-2">
        {row.status === "error" && hasDesc && row.error ? (
          <p className="flex items-start gap-1.5 text-[12px] text-danger">
            <Icons.alert className="mt-px size-3.5 shrink-0" /> {row.error}
          </p>
        ) : awaitingDupConfirm && row.duplicate ? (
          <p className="text-[12px] text-warning">
            Изглежда, че вече съществува: „{row.duplicate.name}“. Създай нов въпреки това?
          </p>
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
   Related-products preview (same-brand siblings auto-linked on create)
--------------------------------------------------------------------------- */
type RelatedSibling = {
  cloudcartId: number;
  name: string;
  image: string | null;
  price: number | null;
  category: string | null;
};

/**
 * Reads the same getBrandSiblings() the create route uses, so the operator sees
 * EXACTLY which products will become the "you might also like" block before
 * confirming. Read-only; renders nothing when the row has no same-brand matches.
 */
function RelatedPreview({
  row,
  categoryName,
}: {
  row: ReviewRow;
  categoryName: string | null;
}) {
  const [state, setState] = React.useState<
    | { status: "loading" }
    | { status: "done"; brand: string | null; siblings: RelatedSibling[] }
  >({ status: "loading" });

  React.useEffect(() => {
    let alive = true;
    const params = new URLSearchParams();
    if (row.brand) params.set("brand", row.brand);
    if (row.name) params.set("name", row.name);
    if (categoryName) params.set("category", categoryName);
    // No synchronous setState here — initial render is already "loading", and
    // the result is applied asynchronously in the fetch callbacks below.
    fetch(`/api/catalog/related-products?${params.toString()}`)
      .then((r) => r.json())
      .then((d: { brand?: string | null; siblings?: RelatedSibling[] }) => {
        if (!alive) return;
        setState({
          status: "done",
          brand: d.brand ?? null,
          siblings: Array.isArray(d.siblings) ? d.siblings : [],
        });
      })
      .catch(() => {
        if (alive) setState({ status: "done", brand: null, siblings: [] });
      });
    return () => {
      alive = false;
    };
  }, [row.brand, row.name, categoryName]);

  if (state.status === "loading") {
    return (
      <div className="flex items-center gap-2 text-[11px] text-cream-faint md:col-span-2">
        <Icons.loader className="size-3 animate-spin" /> Търся свързани продукти…
      </div>
    );
  }
  if (state.siblings.length === 0) return null;

  return (
    <div className="space-y-2 rounded-lg border border-line bg-surface/50 px-3.5 py-3 md:col-span-2">
      <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.12em] text-brass">
        <Icons.link className="size-3.5" /> Свързани продукти
      </div>
      <p className="text-[12px] text-cream-muted">
        Ще се свържат <strong className="text-cream">{state.siblings.length}</strong>{" "}
        {state.siblings.length === 1 ? "продукт" : "продукта"}
        {state.brand ? (
          <>
            {" "}от <strong className="text-cream">{state.brand}</strong>
          </>
        ) : null}{" "}
        (същата марка) като „you might also like“ в магазина.
      </p>
      <div className="flex flex-wrap gap-1.5">
        {state.siblings.map((s) => (
          <span
            key={s.cloudcartId}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2 py-1 text-[11px] text-cream-muted"
            title={s.name}
          >
            {s.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={s.image} alt="" className="size-4 rounded-sm object-cover" />
            ) : null}
            <span className="max-w-[12rem] truncate">{s.name}</span>
          </span>
        ))}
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
        "flex items-start gap-3 rounded-lg border px-3.5 py-3 md:col-span-2",
        likely ? "border-warning/40 bg-warning/5" : "border-line bg-surface/50",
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
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { key: "clean", label: "Студио", icon: Icons.wine },
  { key: "scene", label: "Сцена", icon: Icons.image },
  { key: "brand", label: "Марка", icon: Icons.stamp },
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
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.12em] text-brass">
          <Icons.image className="size-3.5" /> AI снимки
        </div>
        {status === "ready" ? (
          <button
            type="button"
            onClick={go}
            className="-mx-2 -my-2.5 flex items-center gap-1 px-2 py-2.5 text-[11px] text-cream-faint transition-colors hover:text-brass"
          >
            <Icons.refresh className="size-3" /> Регенерирай
          </button>
        ) : null}
      </div>

      {/* The three slides are always visible — empty tiles read as "this is what
          you'll get", replacing a paragraph of explanation. */}
      <div className="grid grid-cols-3 gap-1.5">
        {IMAGE_SLOTS.map((s) => {
          const u = slots[s.key];
          return (
            <div key={s.key} className="space-y-1">
              {u ? (
                <a
                  href={u}
                  target="_blank"
                  rel="noreferrer"
                  className="block aspect-square overflow-hidden rounded-md border border-line bg-surface hover:border-brass"
                  title="Виж в нов прозорец"
                >
                  {/* Remote Storage URLs — plain <img> avoids Next/Image domain config. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={u} alt={s.label} className="size-full object-cover" />
                </a>
              ) : (
                <div
                  className={cn(
                    "flex aspect-square w-full items-center justify-center rounded-md border bg-surface/60",
                    generating ? "border-line" : "border-dashed border-line",
                  )}
                >
                  {generating ? (
                    <Icons.loader className="size-4 animate-spin text-brass" />
                  ) : (
                    <s.icon className="size-4 text-cream-faint/70" />
                  )}
                </div>
              )}
              <span className="block text-center text-[10px] uppercase tracking-wide text-cream-faint">
                {s.label}
              </span>
            </div>
          );
        })}
      </div>

      {!started ? (
        <div className="space-y-2">
          <label className="block space-y-1">
            <span className="text-[11px] text-cream-faint">Връзка към снимка на бутилката (по избор)</span>
            <input
              type="url"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              placeholder="https://…"
              className="w-full rounded-md border border-line bg-surface px-2.5 py-2 text-[11.5px] text-cream placeholder:text-cream-faint focus:border-brass focus:outline-none sm:py-1.5"
            />
          </label>
          <Button variant="secondary" size="sm" className="w-full" onClick={go}>
            <Icons.sparkles className="size-3.5" /> Генерирай снимки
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
      ) : null}

      {status === "ready" && row.imageError ? (
        <p className="flex items-start gap-1.5 text-[10.5px] text-warning">
          <Icons.alert className="mt-px size-3 shrink-0" /> {row.imageError}
        </p>
      ) : null}
      {started ? (
        <p className="text-[10.5px] leading-snug text-cream-faint">
          {generating
            ? "Студио + марка са готови. Сцената (AI) се генерира, обикновено 1 до 3 минути (понякога повече)."
            : "Готово. Снимките се виждат тук за преглед."}
        </p>
      ) : null}
    </div>
  );
}
