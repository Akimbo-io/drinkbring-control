"use client";

/**
 * <BlogQueue> — the interactive work-queue for /blog.
 *
 * Turns the (previously passive) status counts into the primary navigation:
 * four count-tabs (Всички / Чернови / За преглед / Публикувани) + a search box
 * + a "само с предупреждения" toggle narrow the already-loaded post slice on the
 * client (no refetch). The list itself is the UNCHANGED <ArticleCard>. The
 * operator lands on the bucket that needs a human (За преглед) by default, so
 * "what needs me now?" is answered before the first scroll.
 *
 * Mirrors the Дневник feed (log-feed.tsx) idiom: chips with live counts using
 * the canonical active-toggle classes, per-filter empty states, client-only
 * state (the page stays a server component; posts were already serialised to
 * <ArticleCard>, so this wrapper adds zero new payload).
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
}: {
  posts: BlogPostRow[];
  publishLive: boolean;
  /** Store-wide published count (full CloudCart timeline). The Публикувани tab
   *  count reflects only the loaded window; this echoes the real total. */
  totalPublished: number;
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

  // Empty store — keep the original onboarding empty-state verbatim.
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
      {/* Control bar — replaces the old wrapping „Статии" card header. */}
      <div className="mb-4 space-y-3 border-b border-line pb-4">
        <div
          role="tablist"
          aria-label="Филтър по статус"
          className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-0.5"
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
                  "inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border px-3 py-1.5 text-xs transition-colors",
                  active
                    ? "border-brass/60 bg-brass/10 text-brass"
                    : "border-line bg-surface/40 text-cream-muted hover:border-line-strong",
                )}
              >
                {t.label}
                <span
                  className={cn(
                    "mono-num text-[11px]",
                    active ? "text-brass" : "text-cream-faint",
                  )}
                >
                  {counts[t.value]}
                </span>
                {t.value === "in_review" && counts.in_review > 0 ? (
                  <span className="size-1.5 rounded-full bg-warning" aria-hidden />
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Icons.search
              className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-cream-faint"
              aria-hidden
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Търси по заглавие, дума или клъстър"
              aria-label="Търси статия"
              className="w-full rounded-md border border-line bg-surface/40 py-2 pl-9 pr-9 text-xs text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60"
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
              "inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-3 py-2 text-xs transition-colors",
              warningsOnly
                ? "border-brass/60 bg-brass/10 text-brass"
                : "border-line bg-surface/40 text-cream-muted hover:border-line-strong",
            )}
          >
            <Icons.filter className="size-3.5" aria-hidden />
            само с предупреждения
          </button>
        </div>

        {isFiltered || showPublishedTotal ? (
          <p className="text-[11px] text-cream-faint" aria-live="polite">
            Показани {filtered.length} от {posts.length}
            {showPublishedTotal
              ? ` · общо ${totalPublished} публикувани в магазина`
              : ""}
          </p>
        ) : null}
      </div>

      {/* List / filtered-empty state */}
      <div role="tabpanel" className="space-y-2.5">
        {filtered.length === 0 ? (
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
        ) : (
          filtered.map((p) => (
            <ArticleCard key={p.id} post={p} publishLive={publishLive} />
          ))
        )}
      </div>
    </section>
  );
}
