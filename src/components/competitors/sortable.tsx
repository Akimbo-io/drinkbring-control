"use client";

/**
 * Client-side sorting for the competitor tables. Sorting only rearranges the
 * rows the server page already loaded (the top slice) — it never refetches.
 *
 * Header pattern per the a11y spec: a real <button> inside the <th>,
 * aria-sort on the <th>, a visible direction indicator, and a third click
 * on the same column clears the sort (back to the server's default order).
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { Icons } from "@/components/ui/icons";
import { Th } from "@/components/ui/table";

export type SortDir = "asc" | "desc";
export type SortState<K extends string> = { key: K; dir: SortDir } | null;

/** asc → desc → cleared cycle per column; switching columns starts at asc. */
export function useTableSort<K extends string>(initial: SortState<K> = null) {
  const [sort, setSort] = React.useState<SortState<K>>(initial);
  const toggle = React.useCallback((key: K) => {
    setSort((prev) => {
      if (!prev || prev.key !== key) return { key, dir: "asc" };
      if (prev.dir === "asc") return { key, dir: "desc" };
      return null; // third click clears the sort
    });
  }, []);
  return { sort, toggle };
}

/**
 * Sort a copy of `rows` by the active column. Missing values always sink to
 * the bottom regardless of direction; ties keep the original (server) order.
 */
export function sortRows<T, K extends string>(
  rows: T[],
  sort: SortState<K>,
  value: (row: T, key: K) => string | number | null,
): T[] {
  if (!sort) return rows;
  const dir = sort.dir === "asc" ? 1 : -1;
  return rows
    .map((row, i) => ({ row, i }))
    .sort((a, b) => {
      const va = value(a.row, sort.key);
      const vb = value(b.row, sort.key);
      if (va == null && vb == null) return a.i - b.i;
      if (va == null) return 1;
      if (vb == null) return -1;
      const cmp =
        typeof va === "string" || typeof vb === "string"
          ? String(va).localeCompare(String(vb), "bg")
          : va - vb;
      return cmp !== 0 ? cmp * dir : a.i - b.i;
    })
    .map((x) => x.row);
}

/** Sortable column header: <button> in a <th scope="col"> with aria-sort. */
export function SortableTh<K extends string>({
  label,
  sortKey,
  sort,
  onToggle,
  align,
  className,
  hint,
}: {
  label: string;
  sortKey: K;
  sort: SortState<K>;
  onToggle: (key: K) => void;
  align?: "right" | "center";
  className?: string;
  /** Explanatory tooltip + info icon (e.g. what "Съвпадение" means). When
   *  set, it replaces the default "Сортирай по …" title. */
  hint?: string;
}) {
  const dir = sort?.key === sortKey ? sort.dir : null;
  return (
    <Th
      scope="col"
      aria-sort={
        dir === "asc" ? "ascending" : dir === "desc" ? "descending" : "none"
      }
      className={cn(
        align === "right" && "text-right",
        align === "center" && "text-center",
        className,
      )}
    >
      <button
        type="button"
        onClick={() => onToggle(sortKey)}
        title={hint ?? `Сортирай по ${label}`}
        className={cn(
          "-my-2.5 inline-flex items-center gap-1 py-2.5 cursor-pointer select-none",
          align === "center" && "justify-center",
          "transition-colors hover:text-cream",
          dir ? "text-cream" : "text-cream-faint",
        )}
      >
        {label}
        {hint ? <Icons.info className="size-3 shrink-0 opacity-70" aria-hidden /> : null}
        {dir === "asc" ? (
          <Icons.arrowUp className="size-3 shrink-0" aria-hidden />
        ) : dir === "desc" ? (
          <Icons.arrowDown className="size-3 shrink-0" aria-hidden />
        ) : (
          <Icons.chevronsUpDown
            className="size-3 shrink-0 opacity-50"
            aria-hidden
          />
        )}
      </button>
    </Th>
  );
}
