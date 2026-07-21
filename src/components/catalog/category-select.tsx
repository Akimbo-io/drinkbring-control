"use client";

import * as React from "react";
import { cn } from "@/lib/cn";
import { Icons } from "@/components/ui/icons";
import type { CcCategory } from "@/lib/cloudcart";

/**
 * Drop CloudCart's marketing tail so the picker shows a short label:
 *   "Уиски – премиум селекция … | Drinkbring.com" → "Уиски"
 *   "Алкохолни напитки - богат избор … | Drinkbring.com" → "Алкохолни напитки"
 * Splits on " | " and on a space-padded dash (en-dash or hyphen). A slash
 * ("Американско уиски / Бърбън") is kept since it's part of the real name.
 */
function cleanName(name: string): string {
  return name
    .split(" | ")[0]
    .split(/\s[–—-]\s/)[0]
    .trim();
}

type Node = { cat: CcCategory; depth: number; crumb: string };

/** Flatten the tree depth-first so children sit under their parent, indented. */
function buildNodes(categories: CcCategory[]): Node[] {
  const byParent = new Map<number | null, CcCategory[]>();
  for (const c of categories) {
    const arr = byParent.get(c.parentId) ?? [];
    arr.push(c);
    byParent.set(c.parentId, arr);
  }
  for (const arr of byParent.values()) {
    arr.sort((a, b) => cleanName(a.name).localeCompare(cleanName(b.name), "bg"));
  }
  const out: Node[] = [];
  const known = new Set(categories.map((c) => c.id));
  const walk = (parentId: number | null, depth: number, crumbPrefix: string) => {
    for (const c of byParent.get(parentId) ?? []) {
      const label = cleanName(c.name);
      const crumb = crumbPrefix ? `${crumbPrefix} › ${label}` : label;
      out.push({ cat: c, depth, crumb });
      walk(c.id, depth + 1, crumb);
    }
  };
  walk(null, 0, "");
  // Orphans (parent id not present in the list) get surfaced at the root.
  for (const c of categories) {
    if (c.parentId != null && !known.has(c.parentId) && !out.some((n) => n.cat.id === c.id)) {
      out.push({ cat: c, depth: 0, crumb: cleanName(c.name) });
    }
  }
  return out;
}

export function CategorySelect({
  categories,
  value,
  onChange,
  disabled,
  className,
}: {
  categories: CcCategory[];
  value: number;
  onChange: (id: number) => void;
  disabled?: boolean;
  /** Restyle the trigger — the table wants a bare cell, the review drawer wants
   *  the same filled well as the inputs beside it. */
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const rootRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const nodes = React.useMemo(() => buildNodes(categories), [categories]);
  const byId = React.useMemo(() => new Map(nodes.map((n) => [n.cat.id, n])), [nodes]);
  const current = byId.get(value);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return nodes;
    return nodes.filter((n) => n.crumb.toLowerCase().includes(q));
  }, [nodes, query]);

  // Close + reset search together, so the next open always starts clean.
  const close = React.useCallback(() => {
    setOpen(false);
    setQuery("");
  }, []);

  // Close on outside click / Escape (setState here lives in event callbacks,
  // not synchronously in the effect body).
  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Element)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);

  // Focus the search once the popover paints (DOM side-effect only).
  React.useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => (open ? close() : setOpen(true))}
        className={cn(
          "flex w-full items-center justify-between gap-1.5 rounded-md px-2 py-1.5 text-left text-[13px]",
          "border border-transparent text-cream",
          "hover:bg-surface-2 hover:border-line",
          "focus:outline-none focus:border-brass focus:bg-surface",
          "disabled:cursor-not-allowed disabled:opacity-50",
          className,
          open && "border-brass bg-surface",
        )}
      >
        <span className={cn("line-clamp-1", !current && "text-cream-faint")}>
          {current ? cleanName(current.cat.name) : value ? `#${value}` : "Избери категория"}
        </span>
        <Icons.chevronsUpDown className="size-3.5 shrink-0 text-cream-faint" />
      </button>

      {open ? (
        <div
          className={cn(
            "absolute right-0 z-30 mt-1 w-[min(20rem,calc(100vw-2rem))] overflow-hidden rounded-lg sm:left-0 sm:right-auto",
            "border border-line-strong bg-surface shadow-[0_12px_32px_-8px_oklch(0.3_0.02_40/0.25)]",
          )}
        >
          <div className="flex items-center gap-2 border-b border-line px-2.5 py-2 focus-within:border-brass/60">
            <Icons.search className="size-3.5 text-cream-faint" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Търси категория…"
              className="w-full bg-transparent text-[13px] text-cream placeholder:text-cream-faint focus:outline-none focus-visible:outline-none"
            />
          </div>
          <ul className="max-h-72 overflow-y-auto py-1">
            {filtered.length === 0 ? (
              <li className="px-3 py-2 text-[12px] text-cream-faint">Няма съвпадение</li>
            ) : (
              filtered.map((n) => {
                const selected = n.cat.id === value;
                return (
                  <li key={n.cat.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onChange(n.cat.id);
                        close();
                      }}
                      style={{ paddingLeft: `${0.75 + n.depth * 0.85}rem` }}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 py-1.5 pr-3 text-left text-[13px]",
                        "hover:bg-surface-2",
                        selected ? "text-brass font-medium" : n.depth === 0 ? "text-cream" : "text-cream-muted",
                      )}
                    >
                      <span className="line-clamp-1">{cleanName(n.cat.name)}</span>
                      {selected ? <Icons.check className="size-3.5 shrink-0 text-brass" /> : null}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
