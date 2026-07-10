/**
 * Pager for the catalog table — the .pager from the 02 · Таблица mockup.
 *
 * Server component: pure <Link>s wired to ?page= so paging is shareable and the
 * server fetches the right slice. Range/total copy is built from REAL counts
 * (the active stage's total + the catalog total), never placeholders.
 */
import Link from "next/link";
import { Icons } from "@/components/ui/icons";
import { cn } from "@/lib/cn";

/** Compact page list with ellipsis, e.g. 1 … 4 5 6 … 43. */
function pageList(current: number, totalPages: number): (number | "…")[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages = new Set<number>([
    1,
    totalPages,
    current - 1,
    current,
    current + 1,
  ]);
  const sorted = [...pages].filter((p) => p >= 1 && p <= totalPages).sort((a, b) => a - b);
  const out: (number | "…")[] = [];
  let prev = 0;
  for (const p of sorted) {
    if (p - prev > 1) out.push("…");
    out.push(p);
    prev = p;
  }
  return out;
}

export function CatalogPager({
  page,
  pageSize,
  stageTotal,
  stageNoun,
  catalogTotal,
  stageParam,
}: {
  /** 1-based current page. */
  page: number;
  pageSize: number;
  /** Total rows in the active stage. */
  stageTotal: number;
  /** Noun describing the active stage, e.g. "за одобрение" / "в каталога". */
  stageNoun: string;
  /** Whole-catalog total for the trailing copy. */
  catalogTotal: number;
  /** Active stage param, re-attached to every page link (null = default). */
  stageParam: string | null;
}) {
  const num = (n: number) => n.toLocaleString("bg-BG");
  const totalPages = Math.max(1, Math.ceil(stageTotal / pageSize));
  const from = stageTotal === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(stageTotal, page * pageSize);

  const href = (p: number) => {
    const params = new URLSearchParams();
    if (stageParam) params.set("stage", stageParam);
    if (p > 1) params.set("page", String(p));
    const qs = params.toString();
    return qs ? `/catalog?${qs}` : "/catalog";
  };

  const pages = pageList(page, totalPages);
  const hasPrev = page > 1;
  const hasNext = page < totalPages;

  return (
    <div className="flex flex-wrap items-center justify-between gap-4 px-0.5 py-1">
      <p className="text-[12.5px] text-cream-faint">
        Показваме{" "}
        <b className="font-semibold text-cream-muted tabular-nums">
          {num(from)}–{num(to)}
        </b>{" "}
        от{" "}
        <b className="font-semibold text-cream-muted tabular-nums">
          {num(stageTotal)}
        </b>{" "}
        {stageNoun} · общо{" "}
        <b className="font-semibold text-cream-muted tabular-nums">
          {num(catalogTotal)}
        </b>{" "}
        в каталога
      </p>

      {totalPages > 1 ? (
        <nav aria-label="Страници" className="flex flex-wrap items-center justify-end gap-1">
          <PageLink
            href={href(page - 1)}
            disabled={!hasPrev}
            ariaLabel="Назад"
          >
            <Icons.chevronLeft className="size-4" />
          </PageLink>
          {pages.map((p, i) =>
            p === "…" ? (
              <span
                key={`dots-${i}`}
                className="px-0.5 text-cream-faint"
                aria-hidden
              >
                …
              </span>
            ) : (
              <PageLink
                key={p}
                href={href(p)}
                active={p === page}
                ariaLabel={`Страница ${p}`}
                ariaCurrent={p === page}
              >
                <span className="tabular-nums">{p}</span>
              </PageLink>
            ),
          )}
          <PageLink
            href={href(page + 1)}
            disabled={!hasNext}
            ariaLabel="Напред"
          >
            <Icons.chevronRight className="size-4" />
          </PageLink>
        </nav>
      ) : null}
    </div>
  );
}

function PageLink({
  href,
  active,
  disabled,
  ariaLabel,
  ariaCurrent,
  children,
}: {
  href: string;
  active?: boolean;
  disabled?: boolean;
  ariaLabel: string;
  ariaCurrent?: boolean;
  children: React.ReactNode;
}) {
  const base = cn(
    "inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border text-[12.5px] font-semibold",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
  );
  if (disabled) {
    return (
      <span
        aria-disabled
        aria-label={ariaLabel}
        className={cn(base, "border-transparent text-cream-faint/40")}
      >
        {children}
      </span>
    );
  }
  return (
    <Link
      href={href}
      scroll={false}
      aria-label={ariaLabel}
      aria-current={ariaCurrent ? "page" : undefined}
      className={cn(
        base,
        active
          ? "border-line-strong bg-surface-2 text-cream"
          : "border-transparent text-cream-muted hover:border-line hover:bg-surface-2",
      )}
    >
      {children}
    </Link>
  );
}
