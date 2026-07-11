"use client";

/**
 * Dense data table (.dt) from the 02 · Таблица mockup, plus all the interactive
 * behaviour the mockup implies: per-row + tri-state select-all checkboxes, the
 * dark SelectionBar, client-side in-stage filter + column sort, and the
 * "Прегледай" rowbtn that opens the EXISTING PushModal conveyor (kept intact).
 *
 * Selection / filter / sort are local UI state. Stage and paging live in the URL
 * and are owned by the server page — this component only re-orders/filters the
 * rows it was handed.
 */
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { EmptyState } from "@/components/ui/empty";
import { cn } from "@/lib/cn";
import { eur } from "@/lib/format";
import { ProductThumb } from "@/components/ui/product-thumb";
import { PushModal } from "@/components/catalog/push-modal";
import { SelectionBar, type SelectionRow } from "@/components/catalog/selection-bar";
import { RowEnrichButton } from "@/components/catalog/row-enrich-button";
import type { CatalogRow } from "@/components/catalog/catalog-row";

type SortKey = "name" | "price" | "updated";
type SortDir = "asc" | "desc";

function relTime(iso: string | null): string {
  if (!iso) return "—";
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "току-що";
  if (m < 60) return `преди ${m} мин`;
  const h = Math.floor(m / 60);
  if (h < 24) return `преди ${h} ч`;
  return `преди ${Math.floor(h / 24)} д`;
}

function AiBadge({ status }: { status: CatalogRow["aiStatus"] }) {
  switch (status) {
    case "approved":
      return (
        <Badge tone="success">
          <Icons.check className="size-3" /> одобрено
        </Badge>
      );
    case "pushed":
      return <Badge tone="brass">качено в магазина</Badge>;
    case "approve":
      return (
        <Badge tone="warning">
          <Icons.sparkles className="size-3" /> за одобрение
        </Badge>
      );
    default:
      return <span className="text-cream-faint">—</span>;
  }
}

export function CatalogTable({
  rows,
  stageTotal,
  liveEnabled,
  selectable,
  enrichable = false,
  tabs,
  coverage,
}: {
  rows: CatalogRow[];
  /** Real total of the active stage (for the SelectionBar select-all copy). */
  stageTotal: number;
  liveEnabled: boolean;
  /** Approve/to-push stages have a cloudcartId per row → selection is allowed. */
  selectable: boolean;
  /** no-desc stage → each row gets a per-product "Генерирай" button instead. */
  enrichable?: boolean;
  /** Stage tabs + mode badge, rendered on the same row as filter/sort to save
   *  vertical space. Server-rendered, passed in so search/sort state stays here. */
  tabs?: React.ReactNode;
  /** AI-coverage progress bar, rendered just under the toolbar row. */
  coverage?: React.ReactNode;
}) {
  const [query, setQuery] = React.useState("");
  const [sortKey, setSortKey] = React.useState<SortKey>("name");
  const [sortDir, setSortDir] = React.useState<SortDir>("asc");
  const [selected, setSelected] = React.useState<Set<number>>(new Set());
  // Locally approved-this-session ids (from the bulk loop), so the badge flips
  // immediately even before router.refresh re-fetches.
  const [approved, setApproved] = React.useState<Set<number>>(new Set());
  // Conveyor session for the existing PushModal — a snapshot taken on open.
  const [session, setSession] = React.useState<{
    queue: { cloudcart_id: number; name: string; url: string }[];
    index: number;
  } | null>(null);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.sku ?? "").toLowerCase().includes(q) ||
        (r.category ?? "").toLowerCase().includes(q) ||
        (r.cloudcartId != null && String(r.cloudcartId).includes(q)),
    );
  }, [rows, query]);

  const sorted = React.useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    const copy = [...filtered];
    copy.sort((a, b) => {
      if (sortKey === "price") {
        const av = a.price ?? Number.POSITIVE_INFINITY;
        const bv = b.price ?? Number.POSITIVE_INFINITY;
        return (av - bv) * dir;
      }
      if (sortKey === "updated") {
        const av = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
        const bv = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
        return (av - bv) * dir;
      }
      return a.name.localeCompare(b.name, "bg") * dir;
    });
    return copy;
  }, [filtered, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "name" ? "asc" : "desc");
    }
  };

  const ariaSort = (key: SortKey): React.AriaAttributes["aria-sort"] =>
    sortKey === key ? (sortDir === "asc" ? "ascending" : "descending") : "none";

  // Selectable, non-yet-approved rows that are actually on this page.
  const selectableIds = React.useMemo(
    () =>
      sorted
        .filter((r) => r.cloudcartId != null && !approved.has(r.cloudcartId))
        .map((r) => r.cloudcartId as number),
    [sorted, approved],
  );

  const allOnPageSelected =
    selectableIds.length > 0 && selectableIds.every((id) => selected.has(id));
  const someSelected = selectableIds.some((id) => selected.has(id));
  const headerState: "checked" | "mixed" | "empty" = allOnPageSelected
    ? "checked"
    : someSelected
      ? "mixed"
      : "empty";

  const toggleRow = (id: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAll = () =>
    setSelected((prev) => {
      if (allOnPageSelected) {
        const next = new Set(prev);
        selectableIds.forEach((id) => next.delete(id));
        return next;
      }
      return new Set([...prev, ...selectableIds]);
    });

  const selectedRows: SelectionRow[] = React.useMemo(
    () =>
      sorted
        .filter((r) => r.cloudcartId != null && selected.has(r.cloudcartId))
        .map((r) => ({
          cloudcartId: r.cloudcartId as number,
          name: r.name,
          fallbackText: r.fallbackText,
        })),
    [sorted, selected],
  );

  const openReview = (index: number) => {
    // Build the conveyor queue from rows that have a cloudcartId — the modal
    // walks them with ←/→. Index is into that filtered queue.
    const queue = sorted
      .filter((r) => r.cloudcartId != null)
      .map((r) => ({
        cloudcart_id: r.cloudcartId as number,
        name: r.name,
        url: r.url ?? "",
      }));
    if (queue.length === 0) return;
    setSession({ queue, index: Math.max(0, Math.min(index, queue.length - 1)) });
  };

  const queueIndexOf = (id: number | null) => {
    if (id == null) return 0;
    const queue = sorted.filter((r) => r.cloudcartId != null);
    const i = queue.findIndex((r) => r.cloudcartId === id);
    return i === -1 ? 0 : i;
  };

  return (
    <>
      {/* toolbar: stage tabs (left) + in-stage filter & sort (right), one row */}
      <div className="flex flex-wrap items-center gap-3">
        {tabs}
        <div className="grow" />
        <div className="relative min-w-[230px]">
          <Icons.search
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cream-faint"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Филтрирай в етапа по име, номер или категория"
            placeholder="Филтрирай в етапа…"
            className="h-11 w-full rounded-[9px] border border-line bg-surface-2 pl-9 pr-3 text-[13px] text-cream placeholder:text-cream-faint focus:border-brass focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() => toggleSort("name")}
          className="inline-flex min-h-11 items-center gap-2 rounded-[9px] border border-line-strong bg-surface-2 px-3.5 text-[13px] font-medium text-cream-muted hover:border-cream-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
        >
          <Icons.chevronsUpDown className="size-4" /> Подреди
        </button>
      </div>

      {coverage}

      {selectable && selectedRows.length > 0 ? (
        <SelectionBar
          selectedRows={selectedRows}
          stageTotal={stageTotal}
          liveEnabled={liveEnabled}
          allOnPageSelected={allOnPageSelected}
          onSelectAllStage={() =>
            setSelected((prev) => new Set([...prev, ...selectableIds]))
          }
          onClear={() => setSelected(new Set())}
          onApproved={(ids) => {
            setApproved((prev) => new Set([...prev, ...ids]));
            setSelected((prev) => {
              const next = new Set(prev);
              ids.forEach((id) => next.delete(id));
              return next;
            });
          }}
        />
      ) : null}

      <div className="overflow-hidden rounded-lg border border-line bg-surface shadow-sm card-varnish">
        {sorted.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={Icons.check}
              title="Нищо в този етап"
              description="Когато продукт стигне този етап, ще се появи тук."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13.5px]">
              <thead>
                <tr>
                  {selectable ? (
                    <th
                      scope="col"
                      className="sticky top-0 z-10 w-11 border-b border-line bg-ink px-3.5 py-3"
                    >
                      <CheckBox
                        state={headerState}
                        onChange={toggleAll}
                        label="Избери всички на страницата"
                      />
                    </th>
                  ) : null}
                  <SortableTh
                    label="Продукт"
                    active={sortKey === "name"}
                    dir={sortDir}
                    ariaSort={ariaSort("name")}
                    onClick={() => toggleSort("name")}
                  />
                  <th
                    scope="col"
                    className="sticky top-0 z-10 hidden border-b border-line bg-ink px-3.5 py-3 text-left text-[10.5px] font-semibold uppercase tracking-[0.1em] text-cream-faint md:table-cell"
                  >
                    Категория
                  </th>
                  <SortableTh
                    label="Цена"
                    align="right"
                    active={sortKey === "price"}
                    dir={sortDir}
                    ariaSort={ariaSort("price")}
                    onClick={() => toggleSort("price")}
                  />
                  {selectable ? (
                    <th
                      scope="col"
                      className="sticky top-0 z-10 border-b border-line bg-ink px-3.5 py-3 text-left text-[10.5px] font-semibold uppercase tracking-[0.1em] text-cream-faint"
                    >
                      AI описание
                    </th>
                  ) : null}
                  <SortableTh
                    label="Обновено"
                    active={sortKey === "updated"}
                    dir={sortDir}
                    ariaSort={ariaSort("updated")}
                    onClick={() => toggleSort("updated")}
                    className="hidden md:table-cell"
                  />
                  {selectable || enrichable ? (
                    <th
                      scope="col"
                      className="sticky top-0 z-10 border-b border-line bg-ink px-3.5 py-3 text-right text-[10.5px] font-semibold uppercase tracking-[0.1em] text-cream-faint"
                    >
                      Действие
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {sorted.map((row) => {
                  const id = row.cloudcartId;
                  const isApproved = id != null && approved.has(id);
                  const isSelected = id != null && selected.has(id);
                  const status: CatalogRow["aiStatus"] = isApproved
                    ? "approved"
                    : row.aiStatus;
                  return (
                    <tr
                      key={`${id ?? row.sku ?? row.name}`}
                      className={cn(
                        "border-b border-line/60 transition-colors last:border-b-0",
                        isSelected
                          ? "bg-brass/8 hover:bg-brass/12"
                          : "hover:bg-surface-2",
                      )}
                    >
                      {selectable ? (
                        <td className="px-3.5 py-2.5 align-middle">
                          {id != null ? (
                            <CheckBox
                              state={isSelected ? "checked" : "empty"}
                              onChange={() => toggleRow(id)}
                              label={`Избери ${row.name}`}
                            />
                          ) : null}
                        </td>
                      ) : null}
                      <td className="px-3.5 py-2.5 align-middle">
                        <div className="flex items-center gap-3">
                          <ProductThumb name={row.name} image={row.image} />
                          <div className="min-w-0">
                            <div className="font-semibold text-cream">
                              {row.name}
                            </div>
                            <div className="mt-px font-mono text-[11px] text-cream-faint tabular-nums">
                              {row.sku ?? (id != null ? `#${id}` : "—")}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="hidden px-3.5 py-2.5 align-middle text-cream-faint md:table-cell">
                        {row.category ?? "—"}
                      </td>
                      <td className="px-3.5 py-2.5 align-middle text-right font-semibold text-cream tabular-nums">
                        {row.price != null ? eur(row.price) : "—"}
                      </td>
                      {selectable ? (
                        <td className="px-3.5 py-2.5 align-middle">
                          <AiBadge status={status} />
                        </td>
                      ) : null}
                      <td className="hidden px-3.5 py-2.5 align-middle text-cream-faint tabular-nums md:table-cell">
                        {relTime(row.updatedAt)}
                      </td>
                      {selectable || enrichable ? (
                        <td className="px-3.5 py-2.5 align-middle text-right">
                          {enrichable ? (
                            row.url ? (
                              <RowEnrichButton
                                url={row.url}
                                name={row.name}
                                // Straight into review: show the operator the
                                // text that was just written (rows without a
                                // cloudcart_id fall back to the silent refresh).
                                onGenerated={
                                  id != null
                                    ? () =>
                                        setSession({
                                          queue: [
                                            {
                                              cloudcart_id: id,
                                              name: row.name,
                                              url: row.url ?? "",
                                            },
                                          ],
                                          index: 0,
                                        })
                                    : undefined
                                }
                              />
                            ) : (
                              <span className="text-cream-faint">—</span>
                            )
                          ) : id != null ? (
                            <button
                              type="button"
                              onClick={() => openReview(queueIndexOf(id))}
                              className="inline-flex min-h-11 items-center gap-1.5 rounded-[7px] border border-line-strong bg-surface-2 px-3 text-[12px] font-semibold text-cream-muted hover:border-cream-faint hover:bg-surface-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
                            >
                              <Icons.eye className="size-3.5" /> Прегледай
                            </button>
                          ) : (
                            <span className="text-cream-faint">—</span>
                          )}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {session ? (
        <PushModal
          queue={session.queue}
          index={session.index}
          liveEnabled={liveEnabled}
          onNavigate={(index) => setSession((s) => (s ? { ...s, index } : s))}
          onClose={() => setSession(null)}
        />
      ) : null}
    </>
  );
}

function SortableTh({
  label,
  align = "left",
  active,
  dir,
  ariaSort,
  onClick,
  className,
}: {
  label: string;
  align?: "left" | "right";
  active: boolean;
  dir: SortDir;
  ariaSort: React.AriaAttributes["aria-sort"];
  onClick: () => void;
  className?: string;
}) {
  return (
    <th
      scope="col"
      aria-sort={ariaSort}
      className={cn(
        "sticky top-0 z-10 border-b border-line bg-ink px-3.5 py-3 text-[10.5px] font-semibold uppercase tracking-[0.1em]",
        align === "right" ? "text-right" : "text-left",
        active ? "text-cream" : "text-cream-faint",
        className,
      )}
    >
      <button
        type="button"
        onClick={onClick}
        className={cn(
          "-mx-2 -my-3 inline-flex items-center gap-1.5 px-2 py-3 uppercase tracking-[0.1em] hover:text-cream-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass rounded",
          align === "right" ? "flex-row-reverse" : "",
        )}
      >
        {label}
        {active ? (
          <Icons.arrowDown
            aria-hidden
            className={cn(
              "size-3 transition-transform",
              dir === "asc" ? "rotate-180" : "",
            )}
          />
        ) : (
          <Icons.chevronsUpDown aria-hidden className="size-3 opacity-50" />
        )}
      </button>
    </th>
  );
}

/** Custom tri-state checkbox (.ck) — oxblood fill + check, mixed = dash. */
function CheckBox({
  state,
  onChange,
  label,
}: {
  state: "checked" | "mixed" | "empty";
  onChange: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={state === "mixed" ? "mixed" : state === "checked"}
      aria-label={label}
      onClick={onChange}
      className={cn(
        "relative grid size-[18px] place-items-center rounded-[5px] border-[1.5px] transition-colors before:absolute before:-inset-3 before:content-['']",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-1",
        state === "empty"
          ? "border-line-strong bg-surface-2 hover:border-cream-faint"
          : "border-brass bg-brass text-white",
      )}
    >
      {state === "checked" ? (
        <Icons.check className="size-3" strokeWidth={3} />
      ) : state === "mixed" ? (
        <span className="h-0.5 w-2 rounded-full bg-white" />
      ) : null}
    </button>
  );
}
