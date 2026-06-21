"use client";

/**
 * "Ценови монитор" — the interactive heart of /competitors. Owns the client
 * view state the server page can't: the active stage filter, the in-stage text
 * filter, the per-row apply conveyor (PriceModal), and the session-scoped
 * applied/dismissed state. Everything it renders is driven by REAL data passed
 * from the server; it never invents counts or timestamps.
 *
 * Approval is in-table (the mockup's model): each undercut row with a CloudCart
 * id and a suggestPrice() result shows a filled "Приложи" that opens PriceModal
 * seeded over the eligible undercut subset, so ←/→ still walk the queue. The
 * header "Приложи препоръките (N)" opens the same modal at the top of that
 * queue. This replaces the old standalone PriceSuggestions card.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { Table, THead, Tr, Th, TBody, Td } from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty";
import { eur } from "@/lib/format";
import { productInitials, productTint } from "@/lib/product-thumb";
import type { CompetitorPriceRow } from "@/lib/competitors";
import { SortableTh, sortRows, useTableSort } from "./sortable";
import { TrendLine } from "./trend-line";
import { Sparkline } from "./sparkline";
import { StageTabs, type CompetitorStage } from "./stage-tabs";
import { DownloadCsvButton, type CsvRow } from "./csv-button";
import { RefreshPricesButton } from "./refresh-prices-button";
import { PriceModal, type PriceModalItem } from "./price-modal";

/** An eligible undercut suggestion, seeded into PriceModal. */
export type SuggestionRow = PriceModalItem;

/** Bulgarian ordinal suffix: 1-ви, 2-ри, 3-ти, 4-ти… (used for "позиция"). */
function ordinal(n: number): string {
  if (n === 1) return "1-ви";
  if (n === 2) return "2-ри";
  return `${n}-ти`;
}

type SortKey = "name" | "our" | "lowest" | "diff" | "rank";

function sortValue(r: CompetitorPriceRow, key: SortKey): string | number | null {
  switch (key) {
    case "name":
      return r.productName;
    case "our":
      return r.ourPrice;
    case "lowest":
      return r.lowestPrice;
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
  outliersCount,
  liveEnabled,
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
  outliersCount: number;
  liveEnabled: boolean;
}) {
  const router = useRouter();
  const { sort, toggle } = useTableSort<SortKey>({ key: "diff", dir: "desc" });
  const [stage, setStage] = React.useState<CompetitorStage>("all");
  const [filter, setFilter] = React.useState("");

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

  const openApplyAll = () => {
    if (suggestions.length === 0) return;
    setConveyor({ queue: suggestions, index: 0 });
  };

  // Stage filter (client view over the loaded page) + text filter.
  const staged = React.useMemo(() => {
    const q = filter.trim().toLowerCase();
    return rows.filter((r) => {
      if (q) {
        const hay = `${r.productName} ${r.productSku ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (stage === "all") return true;
      // A row with no comparable price can't belong to under/even/above.
      if (r.ourPrice == null || r.lowestPrice == null) return false;
      const d = r.ourPrice - r.lowestPrice;
      if (stage === "undercut") return r.lowestPrice < r.ourPrice;
      if (stage === "even") return Math.abs(d) < 0.005;
      if (stage === "above") return d > 0.005;
      return true;
    });
  }, [rows, stage, filter]);

  const sorted = React.useMemo(
    () => sortRows(staged, sort, sortValue),
    [staged, sort],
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
      {/* ── header (.phead): text left, ONE primary CTA + secondaries right ── */}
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
          <Button
            size="sm"
            onClick={openApplyAll}
            disabled={suggestions.length === 0}
            aria-label={`Приложи препоръките (${suggestions.length})`}
          >
            <Icons.check /> Приложи препоръките ({suggestions.length})
          </Button>
        </div>
      </header>

      {/* ── toolbar: segmented stage filter + in-stage text filter ── */}
      <div className="flex flex-wrap items-center gap-3">
        <StageTabs
          stages={stages}
          active={stage}
          onChange={setStage}
          outliersCount={outliersCount}
          onOutliers={() => {
            document
              .getElementById("quarantine")
              ?.scrollIntoView({ behavior: "smooth", block: "start" });
          }}
        />
        <div className="grow" />
        <div className="relative min-w-[210px] grow sm:grow-0">
          <Icons.search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cream-faint"
            aria-hidden
          />
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Филтрирай в етапа…"
            aria-label="Филтрирай заредените редове по име или SKU"
            className="h-11 w-full rounded-[9px] border border-line bg-surface pl-9 pr-3 text-[13px] text-cream placeholder:text-cream-faint focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60"
          />
        </div>
      </div>

      {/* ── comparison table ── */}
      <div className="overflow-hidden rounded-xl border border-line bg-surface card-varnish">
        {sorted.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={Icons.radar}
              title="Няма редове в този етап"
              description="Смени етапа или изчисти филтъра, за да видиш повече продукти."
            />
          </div>
        ) : (
          <Table>
            <THead>
              <Tr>
                <SortableTh label="Продукт" sortKey="name" sort={sort} onToggle={toggle} />
                <SortableTh label="Нашата цена" sortKey="our" align="right" sort={sort} onToggle={toggle} />
                <SortableTh label="Най-ниска у конкурент" sortKey="lowest" align="right" sort={sort} onToggle={toggle} />
                <Th scope="col">Магазин</Th>
                <Th scope="col" className="text-right">
                  Пазар ср·макс
                </Th>
                <SortableTh label="Разлика" sortKey="diff" align="right" sort={sort} onToggle={toggle} />
                <Th scope="col">Тренд 7 дни</Th>
                <Th scope="col" className="text-right">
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
                const confTone =
                  conf >= 0.7 ? "success" : conf >= 0.55 ? "warning" : "neutral";
                const shopLabel = r.lowestShopName ?? r.lowestShopId ?? "—";
                const eligible = suggestionByProduct.has(r.productId);
                const appliedInfo = applied.get(r.productId);
                const compsCount = r.totalShops - (r.ourPrice != null ? 1 : 0);
                const rankTone = r.ourRank === 1 ? "success" : "neutral";

                return (
                  <Tr
                    key={`${r.productId}-${r.lowestShopId}`}
                    className={appliedInfo ? "bg-success/[0.07] hover:bg-success/[0.1]" : undefined}
                  >
                    <Td>
                      <div className="flex items-center gap-3">
                        <span
                          aria-hidden
                          className="grid size-[34px] shrink-0 place-items-center rounded-lg text-[12px] font-semibold text-white"
                          style={{ background: productTint(r.productName) }}
                        >
                          {productInitials(r.productName)}
                        </span>
                        <div className="min-w-0">
                          <div className="font-medium text-cream">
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
                        </div>
                      </div>
                    </Td>
                    <Td className="text-right tabular-nums text-cream">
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
                    </Td>
                    <Td className="text-right tabular-nums text-cream-muted">
                      {r.lowestShopUrl ? (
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
                    </Td>
                    <Td>
                      <div className="flex items-center gap-2">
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
                        {r.matchConfidence != null ? (
                          <Badge tone={confTone}>{Math.round(conf * 100)}%</Badge>
                        ) : null}
                      </div>
                    </Td>
                    <Td className="text-right font-mono text-[12px] tabular-nums text-cream-faint">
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
                    <Td>
                      <Sparkline
                        trend={r.trend7d}
                        fallback={<TrendLine label="7д" trend={r.trend7d} />}
                      />
                    </Td>
                    <Td className="text-right">
                      <Badge tone={rankTone} className="tabular-nums">
                        {ordinal(r.ourRank)} от {r.totalShops}
                      </Badge>
                    </Td>
                    <Td className="text-right">
                      {appliedInfo ? (
                        <Badge tone="success">
                          <Icons.check className="size-3" aria-hidden /> приложена
                        </Badge>
                      ) : eligible ? (
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => openApply(r.productId)}
                          aria-label={`Приложи коригираната цена за ${r.productName}`}
                        >
                          <Icons.check /> Приложи
                        </Button>
                      ) : r.productUrl ? (
                        // No suggested correction for this row (we already win,
                        // or the match is too weak / quarantined). There is no
                        // read-only preview action, so "Прегледай" opens our own
                        // product page rather than the commit modal.
                        <Button
                          size="sm"
                          variant="secondary"
                          asChild
                        >
                          <a
                            href={r.productUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Прегледай ${r.productName} в drinkbring.com`}
                          >
                            Прегледай
                          </a>
                        </Button>
                      ) : (
                        <span className="text-cream-faint">—</span>
                      )}
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
        )}
      </div>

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
    </>
  );
}
