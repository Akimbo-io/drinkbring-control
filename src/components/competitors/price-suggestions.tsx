"use client";

/**
 * "Предложени корекции" — the approval queue for competitor-driven price
 * corrections. The server page computes suggestions (src/lib/price-rules.ts)
 * and passes plain rows; this component renders them sortable, links each
 * row to our product page and the competitor's listing, and opens the
 * approval dialog, which walks the queue row by row. Nothing is applied
 * without the operator pressing "Одобри".
 *
 * "Отхвърли" persists a dismissal for the (product, shop) pair (db/030) so a
 * bad match stops resurfacing daily: the row is removed optimistically with a
 * "Върни" undo, and the pair stays visible in "Скрити предложения" below.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { ModeBadge } from "@/components/ui/mode-badge";
import { Table, THead, Tr, Th, TBody, Td } from "@/components/ui/table";
import { eur } from "@/lib/format";
import { SortableTh, sortRows, useTableSort } from "./sortable";
import { PriceModal } from "./price-modal";
import { DismissDialog } from "./dismiss-dialog";

export type SuggestionRow = {
  productId: number;
  cloudcartId: number;
  productName: string;
  productUrl: string | null;
  ourPrice: number;
  lowestPrice: number;
  lowestShopId: string;
  lowestShopName: string;
  lowestShopUrl: string | null;
  matchConfidence: number | null;
  suggestedEur: number;
  deltaEur: number;
  dropPct: number;
  capped: boolean;
  reason: string;
};

/** A pair hidden this session — kept for the role=status line + "Върни" undo. */
type HiddenPair = {
  productId: number;
  shopId: string;
  productName: string;
};

const pairKey = (productId: number, shopId: string) => `${productId}:${shopId}`;

type SortKey = "name" | "our" | "lowest" | "suggested" | "drop" | "confidence";

function sortValue(r: SuggestionRow, key: SortKey): string | number | null {
  switch (key) {
    case "name":
      return r.productName;
    case "our":
      return r.ourPrice;
    case "lowest":
      return r.lowestPrice;
    case "suggested":
      return r.suggestedEur;
    case "drop":
      return r.dropPct;
    case "confidence":
      return r.matchConfidence;
  }
}

export function PriceSuggestions({
  rows,
  liveEnabled,
}: {
  rows: SuggestionRow[];
  liveEnabled: boolean;
}) {
  const router = useRouter();
  // Default: biggest drops first — same as the server order, shown honestly
  // as the active sort (the third click returns to the same arrangement).
  const { sort, toggle } = useTableSort<SortKey>({ key: "drop", dir: "desc" });

  // The review conveyor: opening a row freezes the currently visible order,
  // so ←/→ and auto-advance walk exactly the list the operator saw, even
  // while the table refreshes underneath after each approval.
  const [conveyor, setConveyor] = React.useState<{
    queue: SuggestionRow[];
    index: number;
  } | null>(null);
  const [approvedIds, setApprovedIds] = React.useState<number[]>([]);

  // Dismissals ("Отхвърли"): the dialog persists the pair, then we remove the
  // row optimistically and offer an inline "Върни" undo. Keys are per pair —
  // after router.refresh() the same product may legitimately come back with a
  // suggestion from the NEXT credible shop, which must not stay hidden.
  const [dismissTarget, setDismissTarget] = React.useState<SuggestionRow | null>(null);
  const [hidden, setHidden] = React.useState<HiddenPair[]>([]);
  const [undoBusy, setUndoBusy] = React.useState<string | null>(null);
  const [undoError, setUndoError] = React.useState<string | null>(null);

  const hiddenKeys = React.useMemo(
    () => hidden.map((h) => pairKey(h.productId, h.shopId)),
    [hidden],
  );
  const visible = React.useMemo(
    () =>
      sortRows(rows, sort, sortValue).filter(
        (r) => !hiddenKeys.includes(pairKey(r.productId, r.lowestShopId)),
      ),
    [rows, sort, hiddenKeys],
  );

  const handleDismissed = (row: SuggestionRow) => {
    setHidden((prev) =>
      prev.some(
        (h) => h.productId === row.productId && h.shopId === row.lowestShopId,
      )
        ? prev
        : [
            ...prev,
            {
              productId: row.productId,
              shopId: row.lowestShopId,
              productName: row.productName,
            },
          ],
    );
    // Server state changed (db/030 row) — refresh so the suggestion engine
    // recomputes and "Скрити предложения" below picks the pair up.
    router.refresh();
  };

  const undo = async (h: HiddenPair) => {
    const key = pairKey(h.productId, h.shopId);
    if (undoBusy) return;
    setUndoBusy(key);
    setUndoError(null);
    try {
      const res = await fetch("/api/competitors/dismiss", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          product_id: h.productId,
          shop_id: h.shopId,
          restore: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 503) {
        setUndoError("Функцията очаква активиране от техническия екип.");
        return;
      }
      if (!res.ok) {
        throw new Error(data.error ?? "Връщането не успя. Опитай отново.");
      }
      setHidden((prev) =>
        prev.filter(
          (x) => !(x.productId === h.productId && x.shopId === h.shopId),
        ),
      );
      router.refresh();
    } catch (e) {
      setUndoError((e as Error).message);
    } finally {
      setUndoBusy(null);
    }
  };

  if (rows.length === 0 && hidden.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>Предложени корекции на цени</CardTitle>
            <ModeBadge live={liveEnabled} />
          </div>
          <CardDescription>
            Агентът предлага, ти одобряваш — нищо не се прилага автоматично.
            Правилата: изравни най-ниската, закръгли до .99, само сигурни
            съвпадения (≥70%).
          </CardDescription>
        </div>
        <Badge tone="brass">{visible.length} чакат одобрение</Badge>
      </CardHeader>
      <CardContent className="pt-0">
        <Table>
          <THead>
            <Tr>
              <SortableTh label="Продукт" sortKey="name" sort={sort} onToggle={toggle} />
              <SortableTh label="Нашата" sortKey="our" align="right" sort={sort} onToggle={toggle} />
              <SortableTh label="Най-ниска" sortKey="lowest" align="right" sort={sort} onToggle={toggle} />
              <SortableTh label="Предложена" sortKey="suggested" align="right" sort={sort} onToggle={toggle} />
              <SortableTh label="Промяна" sortKey="drop" align="right" sort={sort} onToggle={toggle} />
              <SortableTh label="Сигурност" sortKey="confidence" sort={sort} onToggle={toggle} />
              <Th scope="col" className="text-right">
                Действие
              </Th>
            </Tr>
          </THead>
          <TBody>
            {visible.map((r, i) => {
              const conf = r.matchConfidence ?? 0;
              const confTone =
                conf >= 0.7 ? "success" : conf >= 0.55 ? "warning" : "neutral";
              return (
                <Tr key={r.productId}>
                  <Td>
                    <div className="font-medium text-cream">{r.productName}</div>
                    {r.capped ? (
                      <div className="text-[11px] text-warning">
                        <Icons.flag className="inline size-3 mr-1" />
                        {r.reason}
                      </div>
                    ) : null}
                  </Td>
                  <Td className="text-right tabular-nums text-cream">
                    {r.productUrl ? (
                      <a
                        href={r.productUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Отвори ${r.productName} в drinkbring.com`}
                        title="Отвори в drinkbring.com"
                        className="text-cream hover:text-brass underline-offset-2 hover:underline inline-flex items-center justify-end gap-1"
                      >
                        {eur(r.ourPrice)}
                        <Icons.external className="size-3 opacity-60 shrink-0" aria-hidden />
                      </a>
                    ) : (
                      <>{eur(r.ourPrice)}</>
                    )}
                  </Td>
                  <Td className="text-right tabular-nums text-cream-muted">
                    {r.lowestShopUrl ? (
                      <a
                        href={r.lowestShopUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Отвори офертата в ${r.lowestShopName}`}
                        title={`Отвори в ${r.lowestShopName}`}
                        className="text-cream-muted hover:text-brass underline-offset-2 hover:underline inline-flex items-center justify-end gap-1"
                      >
                        {eur(r.lowestPrice)}
                        <Icons.external className="size-2.5 opacity-60 shrink-0" aria-hidden />
                      </a>
                    ) : (
                      <>{eur(r.lowestPrice)}</>
                    )}
                    <div className="text-[10px] text-cream-faint truncate">
                      {r.lowestShopName}
                    </div>
                  </Td>
                  <Td className="text-right tabular-nums">
                    <span className="text-brass font-medium whitespace-nowrap">
                      {eur(r.suggestedEur)}
                    </span>
                  </Td>
                  <Td className="text-right">
                    <Badge tone={r.dropPct > 10 ? "warning" : "neutral"}>
                      −{r.dropPct.toFixed(1)}%
                    </Badge>
                  </Td>
                  <Td>
                    <Badge tone={confTone}>{Math.round(conf * 100)}%</Badge>
                  </Td>
                  <Td className="text-right">
                    {approvedIds.includes(r.productId) ? (
                      <Badge tone="success">
                        <Icons.check className="size-3" aria-hidden />
                        одобрена
                      </Badge>
                    ) : (
                      <div className="inline-flex items-center justify-end gap-1">
                        <Button
                          size="sm"
                          variant="secondary"
                          aria-label={`Прегледай предложението за ${r.productName}`}
                          onClick={() => setConveyor({ queue: visible, index: i })}
                        >
                          <Icons.eye /> Прегледай
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Отхвърли предложението за ${r.productName}`}
                          onClick={() => setDismissTarget(r)}
                        >
                          <Icons.eyeOff /> Отхвърли
                        </Button>
                      </div>
                    )}
                  </Td>
                </Tr>
              );
            })}
          </TBody>
        </Table>
        {visible.length === 0 ? (
          <p className="text-xs text-cream-faint py-3">
            Няма чакащи предложения в момента.
          </p>
        ) : null}

        {/* Optimistically hidden pairs: announced politely, undoable inline. */}
        <div role="status" aria-live="polite">
          {hidden.length > 0 ? (
            <ul className="mt-3 space-y-1.5">
              {hidden.map((h) => {
                const key = pairKey(h.productId, h.shopId);
                return (
                  <li
                    key={key}
                    className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-cream-muted"
                  >
                    <Icons.eyeOff
                      className="size-3.5 text-cream-faint shrink-0"
                      aria-hidden
                    />
                    <span>
                      Предложението за „{h.productName}“ е скрито.
                    </span>
                    <button
                      type="button"
                      onClick={() => undo(h)}
                      disabled={undoBusy != null}
                      className="text-brass hover:underline underline-offset-2 cursor-pointer disabled:opacity-50 disabled:cursor-default inline-flex items-center gap-1"
                    >
                      {undoBusy === key ? (
                        <Icons.loader className="size-3 animate-spin" aria-hidden />
                      ) : null}
                      Върни
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
        {undoError ? (
          <p role="alert" className="mt-2 text-xs text-danger">
            {undoError}
          </p>
        ) : null}
      </CardContent>

      {conveyor ? (
        <PriceModal
          key={conveyor.queue[conveyor.index].productId}
          rows={conveyor.queue}
          index={conveyor.index}
          approvedIds={approvedIds}
          dismissedKeys={hiddenKeys}
          liveEnabled={liveEnabled}
          onNavigate={(i) =>
            setConveyor((prev) => (prev ? { ...prev, index: i } : prev))
          }
          onApproved={(id) =>
            setApprovedIds((prev) =>
              prev.includes(id) ? prev : [...prev, id],
            )
          }
          onDismissed={(item) => {
            const row = conveyor.queue.find(
              (r) => r.productId === item.productId,
            );
            if (row) handleDismissed(row);
          }}
          onClose={() => setConveyor(null)}
        />
      ) : null}

      {dismissTarget ? (
        <DismissDialog
          target={{
            productId: dismissTarget.productId,
            shopId: dismissTarget.lowestShopId,
            productName: dismissTarget.productName,
            shopName: dismissTarget.lowestShopName,
          }}
          onClose={() => setDismissTarget(null)}
          onDismissed={() => {
            handleDismissed(dismissTarget);
            setDismissTarget(null);
          }}
        />
      ) : null}
    </Card>
  );
}
