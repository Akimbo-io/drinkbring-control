"use client";

/**
 * "Ценови монитор" — the interactive heart of /competitors. Owns the client
 * view state the server page can't: the active stage filter, the debounced
 * product search box (?q=, searched server-side across ALL stages), the per-row
 * "all prices" panel, the per-row apply conveyor (PriceModal), and the
 * session-scoped applied/dismissed state. Everything it renders is driven by REAL data passed
 * from the server; it never invents counts or timestamps.
 *
 * Approval is in-table (the mockup's model): each undercut row with a CloudCart
 * id and a suggestPrice() result shows a filled "Приложи" that opens PriceModal
 * seeded over the eligible undercut subset, so ←/→ still walk the queue. The
 * header "Приложи препоръките (N)" opens the same modal at the top of that
 * queue. This replaces the old standalone PriceSuggestions card.
 */
import * as React from "react";
import { useRouter, usePathname } from "next/navigation";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { Table, THead, Tr, Th, TBody, Td } from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty";
import { eur } from "@/lib/format";
import { ProductThumb } from "@/components/ui/product-thumb";
import type { CompetitorPriceRow } from "@/lib/competitors";
import { cleanSearchQuery } from "@/lib/competitor-search";
import { SortableTh, sortRows, useTableSort } from "./sortable";
import { TrendLine } from "./trend-line";
import { Sparkline } from "./sparkline";
import { StageTabs, type CompetitorStage } from "./stage-tabs";
import { PriceMonitorTableSkeleton } from "./price-monitor-table-skeleton";
import { DownloadCsvButton, type CsvRow } from "./csv-button";
import { RefreshPricesButton } from "./refresh-prices-button";
import { PriceModal, type PriceModalItem } from "./price-modal";
import { DismissDialog } from "./dismiss-dialog";
import { CompetitorOffers } from "./competitor-offers";

/** Wait this long after the last keystroke before searching. */
const SEARCH_DEBOUNCE_MS = 300;
/** Columns in the comparison table (the "all prices" row spans them all). */
const TABLE_COLS = 11;

/** An eligible undercut suggestion, seeded into PriceModal. */
export type SuggestionRow = PriceModalItem;

/** Bulgarian ordinal suffix: 1-ви, 2-ри, 3-ти, 4-ти… (used for "позиция"). */
function ordinal(n: number): string {
  if (n === 1) return "1-ви";
  if (n === 2) return "2-ри";
  return `${n}-ти`;
}

type SortKey = "name" | "our" | "meditredi" | "lowest" | "confidence" | "diff" | "rank";

function sortValue(r: CompetitorPriceRow, key: SortKey): string | number | null {
  switch (key) {
    case "name":
      return r.productName;
    case "our":
      return r.ourPrice;
    case "meditredi":
      return r.mediTrediPrice;
    case "lowest":
      return r.lowestPrice;
    case "confidence":
      return r.matchConfidence;
    case "diff":
      return r.ourPrice != null && r.lowestPrice != null
        ? r.ourPrice - r.lowestPrice
        : null;
    case "rank":
      return r.ourRank;
  }
}

/** A committed correction this session — drives the green applied-row state. */
type AppliedInfo = { price: number | null; at: number };

/** Session-relative time, never a fabricated "преди 2 ч". */
function sinceLabel(at: number): string {
  const mins = Math.round((Date.now() - at) / 60000);
  if (mins < 1) return "току-що";
  if (mins < 60) return `преди ${mins} мин`;
  const hrs = Math.round(mins / 60);
  return `преди ${hrs} ч`;
}

export function PriceMonitor({
  eyebrow,
  title,
  sub,
  rows,
  suggestions,
  csvRows,
  undercut,
  even,
  aboveStrict,
  total,
  avgDiffLabel,
  activeStage,
  outliersCount,
  liveEnabled,
  searchQuery,
  searchTotal,
  anchorDate,
}: {
  eyebrow: string;
  title: string;
  sub: React.ReactNode;
  rows: CompetitorPriceRow[];
  /** Eligible undercut suggestions for THIS page, in apply order (biggest drop first). */
  suggestions: SuggestionRow[];
  csvRows: CsvRow[];
  undercut: number;
  even: number;
  aboveStrict: number;
  total: number;
  /** Whole-set average gap vs the market, preformatted (e.g. "+1,80 €"). */
  avgDiffLabel: string;
  /** Active stage from the URL (?stage=) — the server has ALREADY filtered `rows` to it. */
  activeStage: CompetitorStage;
  outliersCount: number;
  liveEnabled: boolean;
  /** Active product search from the URL (?q=), already applied by the server. */
  searchQuery: string | null;
  /** Number of products matching the search (all stages, all pages). */
  searchTotal: number;
  /** Newest scrape date in the set; older per-shop dates are flagged. */
  anchorDate: string | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  // No client default sort: the server already orders each stage by what matters
  // for it (e.g. "Над нас" leads with the best quality-weighted repricing
  // opportunities, others with most-reliable matches first). The client only
  // re-sorts when the operator clicks a column; a third click returns here, to
  // the server order. Keeping ordering server-side is what lets a tab page
  // through its whole set in the right order, not just the loaded slice.
  const { sort, toggle } = useTableSort<SortKey>(null);
  // The stage is URL state, not local: the server filters the WHOLE set by it
  // before paginating, so the table shows that stage's real rows from anywhere
  // in the set (not just whatever landed on page 1). Switching tabs navigates
  // (and resets to page 1) inside a transition, so the click never feels frozen:
  //  - the clicked tab highlights INSTANTLY via optimistic state, and
  //  - isPending swaps the table for a shimmer skeleton while the server responds.
  const [isPending, startTransition] = React.useTransition();
  // useOptimistic shows the just-clicked tab as active INSTANTLY, then reverts to
  // the URL truth (activeStage) once the navigation settles, with no resync
  // effect needed (browser back/forward and router.refresh stay in step for free).
  const [stage, setOptimisticStage] = React.useOptimistic(activeStage);

  // ── Product search (?q=) ──────────────────────────────────────────────────
  // The box searches the WHOLE tracked set on the server (name + Код, every
  // stage), not just this page. `query` is what is in the box; `pushed` is the
  // last value we sent to the URL. Typing waits SEARCH_DEBOUNCE_MS, then
  // replaces the URL (no history entry per keystroke). The stage stays in the
  // URL while searching, so clearing the box lands back on the same tab.
  const searchProp = searchQuery ?? "";
  const searching = searchProp !== "";
  const [query, setQuery] = React.useState(searchProp);
  const [pushed, setPushed] = React.useState(searchProp);
  // Back/forward or a tab click changed ?q= under us: mirror it in the box
  // (render-time sync, no effect). Our own debounced pushes are ignored here,
  // so a slow response for "chi" never overwrites "chivas" mid-typing.
  const [prevSearchProp, setPrevSearchProp] = React.useState(searchProp);
  if (searchProp !== prevSearchProp) {
    setPrevSearchProp(searchProp);
    if (searchProp !== pushed) {
      setQuery(searchProp);
      setPushed(searchProp);
    }
  }

  const navigateSearch = React.useCallback(
    (q: string) => {
      const params = new URLSearchParams();
      if (activeStage !== "all") params.set("stage", activeStage);
      if (q) params.set("q", q);
      const qs = params.toString();
      startTransition(() => {
        router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
      });
    },
    [activeStage, pathname, router],
  );

  React.useEffect(() => {
    const next = cleanSearchQuery(query);
    if (next === pushed) return;
    // One letter matches half the catalog: wait for a second one.
    if (next.length === 1) return;
    const t = setTimeout(() => {
      setPushed(next);
      navigateSearch(next);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query, pushed, navigateSearch]);

  const clearSearch = () => {
    setQuery("");
    setPushed("");
    navigateSearch("");
  };

  const setStage = (s: CompetitorStage) => {
    // While searching, every tab is "off": any tab click leaves the search.
    if (s === stage && !searching) return;
    const params = new URLSearchParams();
    if (s !== "all") params.set("stage", s);
    const qs = params.toString();
    setQuery("");
    setPushed("");
    startTransition(() => {
      setOptimisticStage(s); // tab looks active immediately
      router.push(qs ? `${pathname}?${qs}` : pathname);
    });
  };

  // "All prices" panel per row: open by default while searching (that is what
  // a search is for), closed otherwise. `flipped` holds the rows the operator
  // toggled away from that default; it resets whenever the search changes.
  const [flipped, setFlipped] = React.useState<{ key: string; ids: Set<number> }>(
    () => ({ key: searchProp, ids: new Set() }),
  );
  const flippedIds = flipped.key === searchProp ? flipped.ids : new Set<number>();
  const isExpanded = (productId: number) =>
    searching ? !flippedIds.has(productId) : flippedIds.has(productId);
  const toggleExpanded = (productId: number) => {
    setFlipped((prev) => {
      const ids = new Set(prev.key === searchProp ? prev.ids : []);
      if (ids.has(productId)) ids.delete(productId);
      else ids.add(productId);
      return { key: searchProp, ids };
    });
  };

  // The apply conveyor: a frozen queue + index, exactly like the retired
  // PriceSuggestions card used, so ←/→ and auto-advance keep working.
  const [conveyor, setConveyor] = React.useState<{
    queue: SuggestionRow[];
    index: number;
  } | null>(null);
  // productId → committed price + time. Real signal from PriceModal.onApproved
  // plus the committed price we seed at open; session-scoped, never persisted.
  const [applied, setApplied] = React.useState<Map<number, AppliedInfo>>(
    () => new Map(),
  );
  // The row whose competitor match is being flagged ("Грешно съвпадение").
  // Reuses DismissDialog (defaults to wrong_match), so any row — not just the
  // ones with an apply suggestion — can be marked as an incorrect match.
  const [dismissTarget, setDismissTarget] = React.useState<{
    productId: number;
    shopId: string;
    productName: string;
    shopName: string;
  } | null>(null);

  // Fast lookup: which rows are eligible to apply (cloudcartId + a suggestion).
  const suggestionByProduct = React.useMemo(() => {
    const m = new Map<number, SuggestionRow>();
    for (const s of suggestions) m.set(s.productId, s);
    return m;
  }, [suggestions]);

  const onApproved = React.useCallback(
    (productId: number, committedPriceEur?: number) => {
      // Use the price actually committed (from the commit response); the
      // suggested price is only a fallback if the modal didn't echo one.
      const s = suggestionByProduct.get(productId);
      const price = committedPriceEur ?? s?.suggestedEur ?? null;
      setApplied((prev) => {
        const next = new Map(prev);
        next.set(productId, { price, at: Date.now() });
        return next;
      });
    },
    [suggestionByProduct],
  );

  const openApply = (productId: number) => {
    const index = suggestions.findIndex((s) => s.productId === productId);
    if (index < 0) return;
    setConveyor({ queue: suggestions, index });
  };

  // Both the stage filter and the product search run on the SERVER (they need
  // the whole set, not just this page); the client only re-sorts by column.
  const sorted = React.useMemo(
    () => sortRows(rows, sort, sortValue),
    [rows, sort],
  );

  const stages = [
    { key: "all" as const, label: "Всички", count: total },
    { key: "undercut" as const, label: "Под нас", count: undercut },
    { key: "even" as const, label: "Наравно", count: even },
    { key: "above" as const, label: "Над нас", count: aboveStrict },
  ];

  const approvedIds = React.useMemo(() => [...applied.keys()], [applied]);

  return (
    <>
      {/* ── header (.phead): text left, secondary actions right. Applying a
          suggested price happens per-row (the filled "Приложи" in each row). ── */}
      <header className="flex flex-col gap-4 border-b border-line/70 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl space-y-2">
          <p className="text-[11px] uppercase tracking-[0.18em] text-brass">
            {eyebrow}
          </p>
          <h1 className="display text-3xl font-medium leading-[1.1] text-cream sm:text-[34px]">
            {title}
          </h1>
          <p className="text-sm leading-relaxed text-cream-muted sm:text-[15px]">
            {sub}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <DownloadCsvButton rows={csvRows} />
          <RefreshPricesButton />
        </div>
      </header>

      {/* ── metric strip (.st-strip): the price pulse at a glance ── */}
      <div className="grid grid-cols-2 overflow-hidden rounded-xl border border-line bg-surface sm:grid-cols-4">
        {[
          { l: "Под нас", v: undercut.toLocaleString("bg-BG"), d: "за реакция", accent: true },
          { l: "Наравно", v: even.toLocaleString("bg-BG"), d: "в крак" },
          { l: "Над нас", v: aboveStrict.toLocaleString("bg-BG"), d: "по-скъпи" },
          { l: "Средна разлика", v: avgDiffLabel, d: "спрямо пазара" },
        ].map((cell, i) => (
          <div
            key={cell.l}
            className={cn(
              "px-5 py-4 border-line/70",
              i % 2 === 0 ? "border-r" : "",
              i < 2 ? "border-b sm:border-b-0" : "",
              "sm:border-r sm:last:border-r-0",
            )}
          >
            <div className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.12em] text-cream-faint">
              {cell.l}
            </div>
            <div
              className={cn(
                "display mt-2 text-[26px] font-bold leading-none tabular-nums sm:text-[30px]",
                cell.accent ? "text-brass" : "text-cream",
              )}
            >
              {cell.v}
            </div>
            <div className="mt-1.5 text-[11px] text-cream-faint">{cell.d}</div>
          </div>
        ))}
      </div>

      {/* ── toolbar: segmented stage filter + product search (all stages) ── */}
      <div className="flex flex-wrap items-center gap-3">
        <StageTabs
          stages={stages}
          active={stage}
          searching={searching}
          onChange={setStage}
          outliersCount={outliersCount}
          onOutliers={() => {
            document
              .getElementById("quarantine")
              ?.scrollIntoView({ behavior: "smooth", block: "start" });
          }}
        />
        <div className="grow" />
        <div
          role="search"
          className="relative w-full min-w-[210px] sm:w-[300px] sm:grow-0"
        >
          <Icons.search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cream-faint"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                clearSearch();
              }
            }}
            placeholder="Търси продукт или Код…"
            aria-label="Търси продукт по име или Код във всички етапи"
            aria-describedby="price-search-hint"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            className="h-11 w-full rounded-[9px] border border-line bg-surface pl-9 pr-9 text-base sm:text-[13px] text-cream placeholder:text-cream-faint focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60 [&::-webkit-search-cancel-button]:hidden"
          />
          <span id="price-search-hint" className="sr-only">
            Търси във всички следени продукти, по име или Код, на кирилица или
            латиница. Думите може да са в произволен ред.
          </span>
          {isPending && query ? (
            <Icons.loader
              className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-brass motion-reduce:animate-none"
              aria-hidden
            />
          ) : query ? (
            <button
              type="button"
              onClick={clearSearch}
              aria-label="Изчисти търсенето"
              title="Изчисти търсенето"
              className="absolute right-1 top-1/2 grid size-9 -translate-y-1/2 cursor-pointer place-items-center rounded-md text-cream-faint transition-colors hover:bg-surface-2 hover:text-cream focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60"
            >
              <Icons.x className="size-4" aria-hidden />
            </button>
          ) : null}
        </div>
      </div>

      {/* ── search banner: makes it obvious the table now shows matches from
          EVERY stage, not the active tab, and offers a one-click way back. ── */}
      {searching ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brass/40 bg-brass/[0.06] px-4 py-3"
          role="status"
          aria-live="polite"
        >
          <p className="text-[13px] text-cream">
            <Icons.search className="mr-1.5 inline size-3.5 -translate-y-px text-brass" aria-hidden />
            Резултати за{" "}
            <b className="font-semibold">„{searchProp}“</b> във всички етапи
            <span className="text-cream-faint">
              {" "}
              · {searchTotal.toLocaleString("bg-BG")}{" "}
              {searchTotal === 1 ? "продукт" : "продукта"}
            </span>
          </p>
          <Button size="sm" variant="secondary" onClick={clearSearch}>
            <Icons.x /> Изчисти търсенето
          </Button>
        </div>
      ) : null}

      {/* ── comparison table ── */}
      {isPending ? (
        // Switching stage: show the shimmer skeleton (row count tracks the
        // current page so the swap barely shifts) while the server returns the
        // new stage's rows. The header, tabs and toolbar above stay mounted.
        <PriceMonitorTableSkeleton
          rows={Math.min(Math.max(sorted.length || 8, 5), 10)}
        />
      ) : (
      <div className="overflow-hidden rounded-xl border border-line bg-surface card-varnish">
        {sorted.length === 0 ? (
          <div className="p-6">
            {searching ? (
              <EmptyState
                icon={Icons.search}
                title={`Няма продукт с „${searchProp}“`}
                description="Търсим по име и Код сред всички следени продукти (без вината и изчерпаните). Провери изписването или опитай с по-малко думи."
                action={
                  <Button size="sm" variant="secondary" onClick={clearSearch}>
                    <Icons.x /> Изчисти търсенето
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={Icons.radar}
                title="Няма редове в този етап"
                description="Смени етапа, за да видиш повече продукти."
              />
            )}
          </div>
        ) : (
          <Table>
            <THead className="[&_th]:bg-ink">
              <Tr>
                <SortableTh label="Продукт" sortKey="name" sort={sort} onToggle={toggle} />
                <SortableTh label="Нашата цена" sortKey="our" align="right" sort={sort} onToggle={toggle} />
                <SortableTh
                  label="Меди Трейд"
                  sortKey="meditredi"
                  align="right"
                  sort={sort}
                  onToggle={toggle}
                  hint="Цената от месечната оферта на търговската фирма Меди Трейд (собственикът на онлайн платформата VM Club). Показва се първа, но не участва в пазарните статистики и препоръките."
                />
                <SortableTh label="Най-ниска у конкурент" sortKey="lowest" align="right" sort={sort} onToggle={toggle} />
                <Th scope="col" className="hidden md:table-cell">Магазин</Th>
                <SortableTh
                  label="Съвпадение"
                  sortKey="confidence"
                  align="center"
                  sort={sort}
                  onToggle={toggle}
                  className="hidden md:table-cell"
                  hint="Колко добре офертата на конкурента съвпада с нашия продукт (същата марка и обем). По-висок процент означава по-надеждно сравнение на цената. Подредено с най-сигурните най-отгоре."
                />
                <Th scope="col" className="hidden text-right md:table-cell">
                  Пазар ср·макс
                </Th>
                <SortableTh label="Разлика" sortKey="diff" align="right" sort={sort} onToggle={toggle} />
                <Th scope="col" className="hidden md:table-cell">Тренд 7 дни</Th>
                <Th scope="col" className="hidden text-right md:table-cell">
                  Позиция
                </Th>
                <Th scope="col" className="text-right">
                  Действие
                </Th>
              </Tr>
            </THead>
            <TBody>
              {sorted.map((r) => {
                const us = r.ourPrice ?? 0;
                const lowest = r.lowestPrice ?? 0;
                const diff = us - lowest;
                const undercutMe =
                  r.ourPrice != null &&
                  r.lowestPrice != null &&
                  r.lowestPrice < r.ourPrice;
                const cheaperMe =
                  r.ourPrice != null &&
                  r.lowestPrice != null &&
                  r.ourPrice < r.lowestPrice;
                const evenMe =
                  r.ourPrice != null &&
                  r.lowestPrice != null &&
                  Math.abs(diff) < 0.005;
                const conf = r.matchConfidence ?? 0;
                const discountPct =
                  r.ourDiscountActive && r.ourRegularPrice && r.ourPrice
                    ? Math.round((1 - r.ourPrice / r.ourRegularPrice) * 100)
                    : 0;
                const confTone =
                  conf >= 0.7 ? "success" : conf >= 0.55 ? "warning" : "neutral";
                const shopLabel = r.lowestShopName ?? r.lowestShopId ?? "—";
                const lowestShopId = r.lowestShopId;
                const eligible = suggestionByProduct.has(r.productId);
                const appliedInfo = applied.get(r.productId);
                const compsCount = r.totalShops - (r.ourPrice != null ? 1 : 0);
                const expanded = isExpanded(r.productId);
                const offersId = `offers-${r.productId}`;

                return (
                  <React.Fragment key={`${r.productId}-${r.lowestShopId}`}>
                  <Tr
                    className={cn(
                      appliedInfo && "bg-success/[0.07] hover:bg-success/[0.1]",
                      expanded && "border-b-0!",
                    )}
                  >
                    <Td>
                      <div className="flex items-center gap-3">
                        <ProductThumb name={r.productName} image={r.productImage} />
                        <div className="min-w-0">
                          <div className="font-medium text-cream">
                            {r.priorityRank != null ? (
                              <span
                                className="mr-1.5 inline-flex items-center gap-0.5 rounded bg-brass/15 px-1 py-0.5 align-middle text-[10px] font-semibold uppercase tracking-wide text-brass"
                                title={`Приоритетен продукт №${r.priorityRank} от списъка на Фрина`}
                              >
                                ★ топ
                              </span>
                            ) : null}
                            {r.productName}
                          </div>
                          {appliedInfo ? (
                            <div className="mt-0.5 inline-flex items-center gap-1.5 text-[12px] font-medium text-success">
                              <Icons.check className="size-3.5 shrink-0" aria-hidden />
                              {appliedInfo.price != null
                                ? `Приложена · намалена на ${eur(appliedInfo.price)} · ${sinceLabel(appliedInfo.at)}`
                                : `Приложена · ${sinceLabel(appliedInfo.at)}`}
                            </div>
                          ) : (
                            <div className="font-mono text-[11px] text-cream-faint">
                              {r.productSku ?? "—"}
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => toggleExpanded(r.productId)}
                            aria-expanded={expanded}
                            aria-controls={expanded ? offersId : undefined}
                            className="-ml-1 mt-0.5 inline-flex min-h-8 cursor-pointer items-center whitespace-nowrap gap-1 rounded-md px-1 text-[12px] font-medium text-brass transition-colors hover:text-cream focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60"
                          >
                            <Icons.chevronDown
                              className={cn(
                                "size-3.5 transition-transform duration-200 motion-reduce:transition-none",
                                expanded && "rotate-180",
                              )}
                              aria-hidden
                            />
                            {expanded ? "Скрий цените" : "Всички цени"} (
                            {r.offers.length})
                          </button>
                        </div>
                      </div>
                    </Td>
                    <Td className="text-right tabular-nums text-cream">
                      <div className="flex flex-col items-end gap-0.5">
                        {r.productUrl ? (
                          <a
                            href={r.productUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Отвори ${r.productName} в drinkbring.com`}
                            title="Отвори в drinkbring.com"
                            className="inline-flex items-center justify-end gap-1 font-semibold text-cream underline-offset-2 hover:text-brass hover:underline"
                          >
                            {eur(us)}
                            <Icons.external className="size-3 shrink-0 opacity-60" aria-hidden />
                          </a>
                        ) : (
                          <span className="font-semibold">{eur(us)}</span>
                        )}
                        {/* On a live storefront promotion: show the regular price
                            struck through + the saved %. Comparison already ranks
                            on the discounted price above. */}
                        {r.ourDiscountActive && r.ourRegularPrice != null ? (
                          <span
                            className="inline-flex items-center gap-1 text-[11px] leading-none"
                            title={`Промоция · редовна цена ${eur(r.ourRegularPrice)}`}
                          >
                            <span className="text-cream-faint line-through">
                              {eur(r.ourRegularPrice)}
                            </span>
                            <span className="rounded bg-success/15 px-1 py-0.5 font-semibold tabular-nums text-success">
                              −{discountPct}%
                            </span>
                          </span>
                        ) : null}
                      </div>
                    </Td>
                    {/* Меди Трейд reference price — shown before the market's
                        lowest (Frina's rule), never part of its stats. */}
                    <Td className="text-right tabular-nums">
                      {r.mediTrediPrice == null ? (
                        <span className="text-cream-faint">—</span>
                      ) : r.mediTrediUrl ? (
                        <a
                          href={r.mediTrediUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Отвори офертата на Меди Трейд за ${r.productName}`}
                          title="Меди Трейд (VM Club)"
                          className="inline-flex items-center justify-end gap-1 font-semibold text-brass underline-offset-2 hover:underline"
                        >
                          {eur(r.mediTrediPrice)}
                          <Icons.external className="size-3 shrink-0 opacity-60" aria-hidden />
                        </a>
                      ) : (
                        <span className="font-semibold text-brass">
                          {eur(r.mediTrediPrice)}
                        </span>
                      )}
                    </Td>
                    <Td className="text-right tabular-nums text-cream-muted">
                      {r.lowestPrice == null ? (
                        <span className="text-cream-faint">—</span>
                      ) : r.lowestShopUrl ? (
                        <a
                          href={r.lowestShopUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Отвори офертата в ${shopLabel}`}
                          title={`Отвори в ${shopLabel}`}
                          className="inline-flex items-center justify-end gap-1 underline-offset-2 hover:text-brass hover:underline"
                        >
                          {eur(lowest)}
                          <Icons.external className="size-3 shrink-0 opacity-60" aria-hidden />
                        </a>
                      ) : (
                        eur(lowest)
                      )}
                      {shopLabel !== "—" ? (
                        <div className="mt-0.5 text-[11px] text-cream-faint md:hidden">
                          {shopLabel}
                        </div>
                      ) : null}
                    </Td>
                    <Td className="hidden md:table-cell">
                      {r.lowestShopUrl ? (
                        <a
                          href={r.lowestShopUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Отвори офертата в ${shopLabel}`}
                          className="inline-flex items-center gap-1 whitespace-nowrap text-[12.5px] font-medium text-cream-muted underline-offset-2 hover:text-brass hover:underline"
                        >
                          {shopLabel}
                          <Icons.external className="size-3 shrink-0 opacity-60" aria-hidden />
                        </a>
                      ) : (
                        <span className="whitespace-nowrap text-[12.5px] font-medium text-cream-muted">
                          {shopLabel}
                        </span>
                      )}
                    </Td>
                    <Td className="hidden text-center md:table-cell">
                      {r.matchConfidence != null ? (
                        <Badge tone={confTone} className="tabular-nums">
                          {Math.round(conf * 100)}%
                        </Badge>
                      ) : (
                        <span className="text-cream-faint">—</span>
                      )}
                    </Td>
                    <Td className="hidden text-right font-mono text-[12px] tabular-nums text-cream-faint md:table-cell">
                      {r.marketAvg != null && r.marketMax != null ? (
                        <span title={`Средна и най-висока сред ${compsCount} конкурентни оферти`}>
                          {r.marketAvg.toFixed(2)} · {r.marketMax.toFixed(2)}
                        </span>
                      ) : (
                        "—"
                      )}
                    </Td>
                    <Td className="text-right">
                      {evenMe ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-surface-3 px-2 py-0.5 text-[12.5px] font-medium text-cream-muted">
                          наравно
                        </span>
                      ) : undercutMe ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-oxblood/15 px-2 py-0.5 text-[12.5px] font-semibold tabular-nums text-oxblood-strong">
                          <Icons.arrowUp className="size-3" aria-hidden />+
                          {eur(Math.abs(diff))}
                        </span>
                      ) : cheaperMe ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-success/15 px-2 py-0.5 text-[12.5px] font-semibold tabular-nums text-success">
                          <Icons.arrowDown className="size-3" aria-hidden />
                          {eur(-Math.abs(diff))}
                        </span>
                      ) : (
                        <span className="text-cream-faint">—</span>
                      )}
                    </Td>
                    <Td className="hidden md:table-cell">
                      <Sparkline
                        trend={r.trend7d}
                        fallback={<TrendLine label="7д" trend={r.trend7d} />}
                      />
                    </Td>
                    <Td className="hidden text-right md:table-cell">
                      <span className="inline-flex items-baseline justify-end gap-1 whitespace-nowrap tabular-nums">
                        <span
                          className={
                            r.ourRank === 1
                              ? "font-semibold text-success"
                              : "font-medium text-cream"
                          }
                        >
                          {ordinal(r.ourRank)}
                        </span>
                        <span className="text-[11px] text-cream-faint">
                          от {r.totalShops}
                        </span>
                      </span>
                    </Td>
                    <Td className="text-right">
                      {appliedInfo ? (
                        <Badge tone="success">
                          <Icons.check className="size-3" aria-hidden /> приложена
                        </Badge>
                      ) : (
                        <div className="inline-flex items-center justify-end gap-2.5 lg:gap-1.5">
                          {eligible ? (
                            <Button
                              size="sm"
                              variant="primary"
                              onClick={() => openApply(r.productId)}
                              aria-label={`Приложи коригираната цена за ${r.productName}`}
                            >
                              <Icons.check /> Приложи
                            </Button>
                          ) : r.productUrl ? (
                            // No suggested correction for this row (we already
                            // win, or the match is too weak / quarantined).
                            // "Прегледай" opens our own product page.
                            <Button size="sm" variant="secondary" asChild>
                              <a
                                href={r.productUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Прегледай ${r.productName} в drinkbring.com`}
                              >
                                Прегледай
                              </a>
                            </Button>
                          ) : null}
                          {/* Mark the competitor match as wrong on ANY row —
                              works even when there's no apply suggestion. */}
                          {lowestShopId ? (
                            <button
                              type="button"
                              onClick={() =>
                                setDismissTarget({
                                  productId: r.productId,
                                  shopId: lowestShopId,
                                  productName: r.productName,
                                  shopName: shopLabel,
                                })
                              }
                              title="Грешно съвпадение — различен продукт"
                              aria-label={`Маркирай съвпадението за ${r.productName} от ${shopLabel} като грешно`}
                              className="grid size-10 lg:size-8 shrink-0 place-items-center rounded-md text-cream-faint transition-colors hover:bg-oxblood/10 hover:text-oxblood-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60"
                            >
                              <Icons.flag className="size-3.5" aria-hidden />
                            </button>
                          ) : null}
                        </div>
                      )}
                    </Td>
                  </Tr>
                  {expanded ? (
                    <Tr className="hover:bg-transparent">
                      <Td colSpan={TABLE_COLS} className="pt-0 pb-4">
                        <CompetitorOffers
                          id={offersId}
                          productName={r.productName}
                          ourPrice={r.ourPrice}
                          offers={r.offers}
                          anchorDate={anchorDate}
                        />
                      </Td>
                    </Tr>
                  ) : null}
                  </React.Fragment>
                );
              })}
            </TBody>
          </Table>
        )}
        {sorted.length > 0 ? (
          <p className="hidden border-t border-line/70 px-4 py-2.5 text-[11.5px] leading-relaxed text-cream-faint md:block lg:hidden">
            Съвпадение показва колко добре офертата на конкурента съвпада с
            нашия продукт (същата марка и обем). По-висок процент означава
            по-надеждно сравнение на цената.
          </p>
        ) : null}
      </div>
      )}

      {conveyor ? (
        <PriceModal
          key={conveyor.queue[conveyor.index].productId}
          rows={conveyor.queue}
          index={conveyor.index}
          approvedIds={approvedIds}
          dismissedKeys={[]}
          liveEnabled={liveEnabled}
          onNavigate={(i) =>
            setConveyor((prev) => (prev ? { ...prev, index: i } : prev))
          }
          onApproved={(id, price) => {
            onApproved(id, price);
            // PriceModal already refreshes after a live commit; this is a
            // belt-and-suspenders re-pull so the server recomputes suggestions.
            router.refresh();
          }}
          onDismissed={() => {
            // Dismiss from the apply conveyor persists the pair (db/030); the
            // refresh recomputes suggestions so the row drops out next render.
            router.refresh();
          }}
          onClose={() => setConveyor(null)}
        />
      ) : null}

      {dismissTarget ? (
        <DismissDialog
          target={dismissTarget}
          onClose={() => setDismissTarget(null)}
          onDismissed={() => {
            setDismissTarget(null);
            // Server recomputes with the pair scrubbed — the row's lowest /
            // rank / trend refresh, or it drops out if that was its only offer.
            router.refresh();
          }}
        />
      ) : null}
    </>
  );
}
