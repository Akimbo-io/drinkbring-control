"use client";

/**
 * "Предложени корекции" — the approval queue for competitor-driven price
 * corrections. The server page computes suggestions (src/lib/price-rules.ts)
 * and passes plain rows; this component renders them sortable, links each
 * row to our product page and the competitor's listing, and opens the
 * approval dialog, which walks the queue row by row. Nothing is applied
 * without the operator pressing "Одобри".
 */
import * as React from "react";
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
import { SortableTh, sortRows, useTableSort } from "./sortable";
import { PriceModal } from "./price-modal";

export type SuggestionRow = {
  productId: number;
  cloudcartId: number;
  productName: string;
  productUrl: string | null;
  ourPrice: number;
  lowestPrice: number;
  lowestShopName: string;
  lowestShopUrl: string | null;
  matchConfidence: number | null;
  suggestedEur: number;
  deltaEur: number;
  dropPct: number;
  capped: boolean;
  reason: string;
};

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
  // Default: biggest drops first — same as the server order, shown honestly
  // as the active sort (the third click returns to the same arrangement).
  const { sort, toggle } = useTableSort<SortKey>({ key: "drop", dir: "desc" });
  const sorted = React.useMemo(
    () => sortRows(rows, sort, sortValue),
    [rows, sort],
  );

  // The review conveyor: opening a row freezes the currently visible order,
  // so ←/→ and auto-advance walk exactly the list the operator saw, even
  // while the table refreshes underneath after each approval.
  const [conveyor, setConveyor] = React.useState<{
    queue: SuggestionRow[];
    index: number;
  } | null>(null);
  const [approvedIds, setApprovedIds] = React.useState<number[]>([]);

  if (rows.length === 0) return null;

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
        <Badge tone="brass">{rows.length} чакат одобрение</Badge>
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
            {sorted.map((r, i) => {
              const conf = r.matchConfidence ?? 0;
              const confTone =
                conf >= 0.7 ? "success" : conf >= 0.55 ? "warning" : "neutral";
              return (
                <Tr key={r.productId}>
                  <Td>
                    {r.productUrl ? (
                      <a
                        href={r.productUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Отвори ${r.productName} в drinkbring.com`}
                        title="Отвори в drinkbring.com"
                        className="font-medium text-cream hover:text-brass underline-offset-2 hover:underline inline-flex items-center gap-1"
                      >
                        {r.productName}
                        <Icons.external className="size-3 opacity-60 shrink-0" aria-hidden />
                      </a>
                    ) : (
                      <div className="font-medium text-cream">{r.productName}</div>
                    )}
                    {r.capped ? (
                      <div className="text-[11px] text-warning">
                        <Icons.flag className="inline size-3 mr-1" />
                        {r.reason}
                      </div>
                    ) : null}
                  </Td>
                  <Td className="text-right tabular-nums text-cream">
                    {r.ourPrice.toFixed(2)} €
                  </Td>
                  <Td className="text-right tabular-nums text-cream-muted">
                    {r.lowestPrice.toFixed(2)} €
                    <div className="text-[10px] text-cream-faint truncate">
                      {r.lowestShopUrl ? (
                        <a
                          href={r.lowestShopUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Отвори офертата в ${r.lowestShopName}`}
                          title={`Отвори в ${r.lowestShopName}`}
                          className="hover:text-brass underline-offset-2 hover:underline inline-flex items-center gap-1 max-w-full"
                        >
                          <span className="truncate">{r.lowestShopName}</span>
                          <Icons.external className="size-2.5 opacity-60 shrink-0" aria-hidden />
                        </a>
                      ) : (
                        r.lowestShopName
                      )}
                    </div>
                  </Td>
                  <Td className="text-right tabular-nums">
                    <span className="text-brass font-medium">
                      {r.suggestedEur.toFixed(2)} €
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
                      <Button
                        size="sm"
                        variant="secondary"
                        aria-label={`Прегледай предложението за ${r.productName}`}
                        onClick={() => setConveyor({ queue: sorted, index: i })}
                      >
                        <Icons.eye /> Прегледай
                      </Button>
                    )}
                  </Td>
                </Tr>
              );
            })}
          </TBody>
        </Table>
      </CardContent>

      {conveyor ? (
        <PriceModal
          key={conveyor.queue[conveyor.index].productId}
          rows={conveyor.queue}
          index={conveyor.index}
          approvedIds={approvedIds}
          liveEnabled={liveEnabled}
          onNavigate={(i) =>
            setConveyor((prev) => (prev ? { ...prev, index: i } : prev))
          }
          onApproved={(id) =>
            setApprovedIds((prev) =>
              prev.includes(id) ? prev : [...prev, id],
            )
          }
          onClose={() => setConveyor(null)}
        />
      ) : null}
    </Card>
  );
}
