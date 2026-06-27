"use client";

/**
 * <BlogQueue> — the interactive editorial body for /blog.
 *
 * Owns the real per-status filter logic (four count-tabs Всички / Чернови /
 * За преглед / Публикувани + a search box over title/keyword/cluster) and lays
 * the results out as the magazine target: a full-width status toolbar, then a
 * two-column grid — LEFT a featured "lead" card plus a 2-up grid of the
 * remaining articles, RIGHT the cadence rail passed in from the server page.
 *
 * Every card is still the UNCHANGED <ArticleCard> accordion (only its collapsed
 * header presentation switches via `variant`), so the full editor, [ДАННИ:]
 * fill-in forms, preview, image-gen and the publish gate are all preserved.
 * Counts/search filter the already-loaded slice on the client (no refetch).
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { EmptyState } from "@/components/ui/empty";
import { ArticleCard } from "@/components/blog/article-card";
import type { BlogPostRow } from "@/lib/blog";

type Segment = "all" | "draft" | "in_review" | "published";

const TABS: { value: Segment; label: string }[] = [
  { value: "all", label: "Всички" },
  { value: "draft", label: "Чернови" },
  { value: "in_review", label: "За преглед" },
  { value: "published", label: "Публикувани" },
];

const SEGMENT_LABEL: Record<Segment, string> = {
  all: "Всички",
  draft: "Чернови",
  in_review: "За преглед",
  published: "Публикувани",
};

export function BlogQueue({
  posts,
  publishLive,
  totalPublished,
  rail,
}: {
  posts: BlogPostRow[];
  publishLive: boolean;
  /** Store-wide published count (full CloudCart timeline). The Публикувани tab
   *  count reflects only the loaded window; this echoes the real total. */
  totalPublished: number;
  /** The cadence rail module, rendered server-side and placed in the right
   *  column so the real per-status counts/search stay in one client component. */
  rail: React.ReactNode;
}) {
  // Live per-status counts over the loaded slice. (Публикувани here = published
  // rows in the loaded window, so the four counts stay internally consistent:
  // Всички = Чернови + За преглед + Публикувани.)
  const counts = React.useMemo(() => {
    const c: Record<Segment, number> = {
      all: posts.length,
      draft: 0,
      in_review: 0,
      published: 0,
    };
    for (const p of posts) c[p.status] += 1;
    return c;
  }, [posts]);

  // Land on the bucket that needs a human: за преглед, else чернови, else all.
  const [segment, setSegment] = React.useState<Segment>(() =>
    counts.in_review > 0 ? "in_review" : counts.draft > 0 ? "draft" : "all",
  );
  const [query, setQuery] = React.useState("");
  const [warningsOnly, setWarningsOnly] = React.useState(false);
  // Collapsed by default: show only the top 3 (featured + 2). Re-collapses
  // whenever the tab / search / warnings filter changes.
  const [expanded, setExpanded] = React.useState(false);
  React.useEffect(() => {
    setExpanded(false);
  }, [segment, query, warningsOnly]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return posts.filter((p) => {
      if (segment !== "all" && p.status !== segment) return false;
      if (warningsOnly && (p.warnings?.length ?? 0) === 0) return false;
      if (q) {
        const hay = `${p.title} ${p.keyword} ${p.cluster ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [posts, segment, query, warningsOnly]);

  // The featured "lead" slot falls back honestly: the in-review article that
  // needs a human, else the next draft, else the first filtered post. Never a
  // fabricated card — if the filter is empty, we render an EmptyState instead.
  const featured = React.useMemo(() => {
    return (
      filtered.find((p) => p.status === "in_review") ??
      filtered.find((p) => p.status === "draft") ??
      filtered[0] ??
      null
    );
  }, [filtered]);

  const rest = React.useMemo(
    () => (featured ? filtered.filter((p) => p.id !== featured.id) : filtered),
    [filtered, featured],
  );

  // Top-3 default: the featured lead + 2 grid cards. The remainder hides behind
  // a "Покажи още" toggle so the page opens compact instead of a long scroll.
  const COLLAPSED_GRID = 2;
  const visibleRest = expanded ? rest : rest.slice(0, COLLAPSED_GRID);
  const hiddenCount = rest.length - visibleRest.length;

  const reset = () => {
    setSegment("all");
    setQuery("");
    setWarningsOnly(false);
  };

  const isFiltered = segment !== "all" || query.trim() !== "" || warningsOnly;
  const showPublishedTotal =
    segment === "published" && totalPublished > counts.published;

  // Roving-focus tablist: ←/→ move selection + focus between tabs.
  const tabRefs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const onTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const dir = e.key === "ArrowRight" ? 1 : -1;
    const next = (idx + dir + TABS.length) % TABS.length;
    setSegment(TABS[next].value);
    tabRefs.current[next]?.focus();
  };

  // Empty store — keep the onboarding empty-state verbatim.
  if (posts.length === 0) {
    return (
      <EmptyState
        icon={Icons.pen}
        title="Все още няма статии"
        description="Натисни „Нова статия“ — избери тема от 12-седмичния план или задай своя. Агентът пише по каталога: реални продукти, реални цени, реални линкове."
      />
    );
  }

  return (
    <section aria-label="Статии">
      {/* Status toolbar: underlined brass-active tabs + search box. */}
      <div className="mb-6 flex flex-col gap-3 border-b border-line pb-4 sm:flex-row sm:items-center">
        <div
          role="tablist"
          aria-label="Филтър по статус"
          className="inline-flex flex-wrap items-center gap-0.5 rounded-[10px] border border-line bg-surface p-[3px]"
        >
          {TABS.map((t, i) => {
            const active = segment === t.value;
            return (
              <button
                key={t.value}
                ref={(el) => {
                  tabRefs.current[i] = el;
                }}
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                onClick={() => setSegment(t.value)}
                onKeyDown={(e) => onTabKeyDown(e, i)}
                className={cn(
                  "inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[7px] px-3 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60",
                  active
                    ? "bg-cream font-semibold text-white"
                    : "text-cream-muted hover:text-cream",
                )}
              >
                {t.label}
                <span
                  className={cn(
                    "rounded-full px-1.5 py-px font-mono text-[11px] tabular-nums",
                    active ? "bg-white/16 text-white" : "bg-surface-3 text-cream-faint",
                  )}
                >
                  {counts[t.value]}
                </span>
                {t.value === "in_review" && counts.in_review > 0 ? (
                  <span
                    className="size-1.5 rounded-full bg-warning"
                    aria-hidden
                  />
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:ml-auto sm:w-64">
          <Icons.search
            className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-cream-faint"
            aria-hidden
          />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Търси заглавие или клъстър"
            aria-label="Търси статия"
            className="min-h-11 w-full rounded-md border border-line bg-surface/40 py-2 pl-9 pr-9 text-xs text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60"
          />
          {query ? (
            <button
              onClick={() => setQuery("")}
              aria-label="Изчисти търсенето"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer text-cream-faint transition-colors hover:text-cream"
            >
              <Icons.x className="size-3.5" />
            </button>
          ) : null}
        </div>

        <button
          type="button"
          onClick={() => setWarningsOnly((v) => !v)}
          aria-pressed={warningsOnly}
          className={cn(
            "inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60",
            warningsOnly
              ? "border-brass/60 bg-brass/10 text-brass"
              : "border-line bg-surface/40 text-cream-muted hover:border-line-strong",
          )}
        >
          <Icons.filter className="size-3.5" aria-hidden />
          само с предупреждения
        </button>
      </div>

      {/* Two-column editorial grid: featured + card grid on the left, the
          cadence rail on the right. The rail drops below the grid on mobile. */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div role="tabpanel" className="min-w-0 space-y-5">
          {isFiltered || showPublishedTotal ? (
            <p className="text-[11px] text-cream-faint" aria-live="polite">
              Показани {filtered.length} от {posts.length}
              {showPublishedTotal
                ? ` · общо ${totalPublished} публикувани в магазина`
                : ""}
            </p>
          ) : null}

          {featured ? (
            <>
              <ArticleCard
                key={featured.id}
                post={featured}
                publishLive={publishLive}
                variant="featured"
              />
              {visibleRest.length > 0 ? (
                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                  {visibleRest.map((p) => (
                    <ArticleCard
                      key={p.id}
                      post={p}
                      publishLive={publishLive}
                      variant="grid"
                    />
                  ))}
                </div>
              ) : null}
              {rest.length > COLLAPSED_GRID ? (
                <div className="flex justify-center pt-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setExpanded((v) => !v)}
                    aria-expanded={expanded}
                  >
                    <Icons.chevronDown
                      className={cn("transition-transform", expanded && "rotate-180")}
                      aria-hidden
                    />
                    {expanded
                      ? "Покажи по-малко"
                      : `Покажи още ${hiddenCount} ${hiddenCount === 1 ? "статия" : "статии"}`}
                  </Button>
                </div>
              ) : null}
            </>
          ) : (
            <EmptyState
              icon={Icons.search}
              title={
                query.trim()
                  ? `Няма съвпадения за „${query.trim()}“`
                  : `Няма статии в „${SEGMENT_LABEL[segment]}“`
              }
              description="Избери друг филтър или изчисти търсенето."
              action={
                <Button variant="ghost" size="sm" onClick={reset}>
                  Покажи всички
                </Button>
              }
            />
          )}
        </div>

        {/* Right rail. */}
        <aside className="lg:sticky lg:top-6 lg:self-start">{rail}</aside>
      </div>
    </section>
  );
}
