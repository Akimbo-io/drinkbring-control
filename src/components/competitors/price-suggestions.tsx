"use client";

/**
 * "Предложени корекции" — the approval queue for competitor-driven price
 * corrections. The server page computes suggestions (src/lib/price-rules.ts)
 * and passes plain rows; this component renders them and opens the approval
 * modal. Nothing is applied without the operator pressing "Одобри и приложи".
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
import { PriceModal } from "./price-modal";

export type SuggestionRow = {
  productId: number;
  cloudcartId: number;
  productName: string;
  ourPrice: number;
  lowestPrice: number;
  lowestShopName: string;
  matchConfidence: number | null;
  suggestedEur: number;
  deltaEur: number;
  dropPct: number;
  capped: boolean;
  reason: string;
};

export function PriceSuggestions({
  rows,
  liveEnabled,
}: {
  rows: SuggestionRow[];
  liveEnabled: boolean;
}) {
  const [active, setActive] = React.useState<SuggestionRow | null>(null);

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
              <Th>Продукт</Th>
              <Th className="text-right">Нашата</Th>
              <Th className="text-right">Най-ниска</Th>
              <Th className="text-right">Предложена</Th>
              <Th className="text-right">Промяна</Th>
              <Th>Сигурност</Th>
              <Th className="text-right">Действие</Th>
            </Tr>
          </THead>
          <TBody>
            {rows.map((r) => {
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
                    {r.ourPrice.toFixed(2)} €
                  </Td>
                  <Td className="text-right tabular-nums text-cream-muted">
                    {r.lowestPrice.toFixed(2)} €
                    <div className="text-[10px] text-cream-faint truncate">
                      {r.lowestShopName}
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
                    <Button size="sm" variant="secondary" onClick={() => setActive(r)}>
                      <Icons.eye /> Прегледай
                    </Button>
                  </Td>
                </Tr>
              );
            })}
          </TBody>
        </Table>
      </CardContent>

      {active ? (
        <PriceModal
          cloudcartId={active.cloudcartId}
          name={active.productName}
          suggestedEur={active.suggestedEur}
          lowestEur={active.lowestPrice}
          lowestShopName={active.lowestShopName}
          liveEnabled={liveEnabled}
          onClose={() => setActive(null)}
        />
      ) : null}
    </Card>
  );
}
