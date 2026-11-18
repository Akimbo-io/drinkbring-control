"use client";

/**
 * Numbered pager for the price monitor. REAL navigation: each page links to
 * `?page=N`, which the server component reads and re-windows
 * getCompetitorPriceData() (a fresh slice with its own 7d/30d history). No fake
 * "1..43" — the numbers shown are the actual reachable pages for the current
 * total, and the active one is non-interactive.
 *
 * 32px+ square hit targets, aria-current on the active page, disabled prev/next
 * at the ends.
 */
import Link from "next/link";
import { Icons } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import type { CompetitorStage } from "@/lib/competitor-stage";

/** Compact page list with leading/trailing edges and a middle window. */
function pageList(current: number, last: number): (number | "dots")[] {
  if (last <= 7)
    return Array.from({ length: last }, (_, i) => i + 1);
  const out: (number | "dots")[] = [1];
  const from = Math.max(2, current - 1);
  const to = Math.min(last - 1, current + 1);
  if (from > 2) out.push("dots");
  for (let p = from; p <= to; p++) out.push(p);
  if (to < last - 1) out.push("dots");
  out.push(last);
  return out;
}

const bg = (n: number) => n.toLocaleString("bg-BG");

export function PricePager({
  offset,
  pageSize,
  total,
  undercut,
  stage = "all",
  q = null,
}: {
  offset: number;
  pageSize: number;
  total: number;
  undercut: number;
  /** Active stage — preserved in every page link so paging stays in-stage. */
  stage?: CompetitorStage;
  /** Active product search (?q=) — preserved so paging stays in the results. */
  q?: string | null;
}) {
  if (total === 0) return null;
  const last = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.floor(offset / pageSize) + 1;
  const fromRow = total === 0 ? 0 : offset + 1;
  const toRow = Math.min(offset + pageSize, total);

  const href = (p: number) => {
    const params = new URLSearchParams();
    if (stage !== "all") params.set("stage", stage);
    if (q) params.set("q", q);
    if (p > 1) params.set("page", String(p));
    const qs = params.toString();
    return qs ? `?${qs}` : "?";
  };
  const cell =
    "inline-flex min-w-10 h-10 sm:min-w-[32px] sm:h-8 items-center justify-center rounded-lg border px-2 text-[12.5px] font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60";

  return (
    <div className="flex flex-wrap items-center justify-between gap-4 px-0.5 py-1">
      <p className="text-[12.5px] text-cream-faint">
        Показваме{" "}
        <b className="font-semibold text-cream-muted tabular-nums">
          {bg(fromRow)}–{bg(toRow)}
        </b>{" "}
        от{" "}
        <b className="font-semibold text-cream-muted tabular-nums">{bg(total)}</b>{" "}
        {q ? (
          "намерени"
        ) : (
          <>
            следени ·{" "}
            <b className="font-semibold text-cream-muted tabular-nums">
              {bg(undercut)}
            </b>{" "}
            под нашата цена
          </>
        )}
      </p>

      {last > 1 ? (
        <nav className="flex items-center gap-1" aria-label="Страници">
          {current > 1 ? (
            <Link
              href={href(current - 1)}
              aria-label="Назад"
              className={cn(cell, "border-transparent text-cream-muted hover:border-line hover:bg-surface-2")}
            >
              <Icons.chevronLeft className="size-4" aria-hidden />
            </Link>
          ) : (
            <span
              aria-hidden
              className={cn(cell, "border-transparent text-cream-faint opacity-40")}
            >
              <Icons.chevronLeft className="size-4" />
            </span>
          )}

          {pageList(current, last).map((p, i) =>
            p === "dots" ? (
              <span key={`d${i}`} className="px-1 text-cream-faint" aria-hidden>
                …
              </span>
            ) : p === current ? (
              <span
                key={p}
                aria-current="page"
                className={cn(cell, "border-line-strong bg-surface-2 text-cream")}
              >
                {bg(p)}
              </span>
            ) : (
              <Link
                key={p}
                href={href(p)}
                aria-label={`Страница ${bg(p)}`}
                className={cn(cell, "border-transparent text-cream-muted hover:border-line hover:bg-surface-2")}
              >
                {bg(p)}
              </Link>
            ),
          )}

          {current < last ? (
            <Link
              href={href(current + 1)}
              aria-label="Напред"
              className={cn(cell, "border-transparent text-cream-muted hover:border-line hover:bg-surface-2")}
            >
              <Icons.chevronRight className="size-4" aria-hidden />
            </Link>
          ) : (
            <span
              aria-hidden
              className={cn(cell, "border-transparent text-cream-faint opacity-40")}
            >
              <Icons.chevronRight className="size-4" />
            </span>
          )}
        </nav>
      ) : null}
    </div>
  );
}
