"use client";

/**
 * "Цени днес" — the comparison table, extracted from the server page so the
 * worker can sort the loaded rows client-side. Product names link to our
 * drinkbring.com page; shop names and the lowest price link to the
 * competitor's listing, so a suspicious pair can be eyeballed in one click.
 */
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { Table, THead, Tr, Th, TBody, Td } from "@/components/ui/table";
import type { CompetitorPriceRow, PriceTrend } from "@/lib/competitors";
import { eur } from "@/lib/format";
import { SortableTh, sortRows, useTableSort } from "./sortable";

/** Compact "7д ▲2.3%" cell line; middot when history is too short. */
function TrendLine({ label, trend }: { label: string; trend: PriceTrend }) {
  if (!trend) {
    return (
      <span
        className="inline-flex items-center gap-1 text-cream-faint"
        title="Няма достатъчно история за този период"
      >
        <span className="text-[10px] uppercase tracking-wider">{label}</span>·
      </span>
    );
  }
  const up = trend.delta > 0;
  const flat = Math.abs(trend.pct) < 0.05;
  const Icon = up ? Icons.trendUp : Icons.trendDown;
  return (
    <span
      className="inline-flex items-center gap-1 tabular-nums"
      title={`Най-ниската пазарна цена: ${trend.from.toFixed(2)} € → ${(
        trend.from + trend.delta
      ).toFixed(2)} €`}
    >
      <span className="text-[10px] uppercase tracking-wider text-cream-faint">
        {label}
      </span>
      {flat ? (
        <span className="text-cream-muted">0.0%</span>
      ) : (
        <>
          <Icon
            className={`size-3 ${up ? "text-success" : "text-oxblood-strong"}`}
          />
          <span className={up ? "text-success" : "text-oxblood-strong"}>
            {up ? "+" : ""}
            {trend.pct.toFixed(1)}%
          </span>
        </>
      )}
    </span>
  );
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

export function PriceTable({ rows }: { rows: CompetitorPriceRow[] }) {
  // The server already sends the biggest differences first — show that as
  // the active sort so the third click honestly returns to the same order.
  const { sort, toggle } = useTableSort<SortKey>({ key: "diff", dir: "desc" });
  const sorted = React.useMemo(
    () => sortRows(rows, sort, sortValue),
    [rows, sort],
  );

  return (
    <Table>
      <THead>
        <Tr>
          <SortableTh label="Продукт" sortKey="name" sort={sort} onToggle={toggle} />
          <SortableTh label="Нашата" sortKey="our" align="right" sort={sort} onToggle={toggle} />
          <SortableTh label="Най-ниска" sortKey="lowest" align="right" sort={sort} onToggle={toggle} />
          <Th scope="col">Магазин</Th>
          <Th scope="col" className="text-right">
            Пазар ср / макс
          </Th>
          <SortableTh label="Разлика" sortKey="diff" align="right" sort={sort} onToggle={toggle} />
          <Th scope="col">Тренд</Th>
          <SortableTh label="Позиция" sortKey="rank" align="right" sort={sort} onToggle={toggle} />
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
          const conf = r.matchConfidence ?? 0;
          const confTone =
            conf >= 0.7 ? "success" : conf >= 0.55 ? "warning" : "neutral";
          const shopLabel = r.lowestShopName ?? r.lowestShopId ?? "—";
          const cheaperMe =
            r.ourPrice != null &&
            r.lowestPrice != null &&
            r.ourPrice < r.lowestPrice;
          const evenMe =
            r.ourPrice != null &&
            r.lowestPrice != null &&
            Math.abs(diff) < 0.005;
          return (
            <Tr key={`${r.productId}-${r.lowestShopId}`}>
              <Td>
                <div className="font-medium text-cream">{r.productName}</div>
                <div className="text-[11px] text-cream-faint mono-num">
                  {r.productSku ?? "—"}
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
                    className="text-cream hover:text-brass underline-offset-2 hover:underline inline-flex items-center justify-end gap-1"
                  >
                    {eur(us)}
                    <Icons.external className="size-3 opacity-60 shrink-0" aria-hidden />
                  </a>
                ) : (
                  <>{eur(us)}</>
                )}
              </Td>
              <Td className="text-right tabular-nums">
                {r.lowestShopUrl ? (
                  <a
                    href={r.lowestShopUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Отвори офертата в ${shopLabel}`}
                    title={`Отвори в ${shopLabel}`}
                    className="hover:text-brass underline-offset-2 hover:underline inline-flex items-center gap-1"
                  >
                    {eur(lowest)}
                    <Icons.external className="size-3 opacity-60 shrink-0" aria-hidden />
                  </a>
                ) : (
                  <>{eur(lowest)}</>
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
                      className="text-cream-muted hover:text-brass underline-offset-2 hover:underline inline-flex items-center gap-1"
                    >
                      {shopLabel}
                      <Icons.external className="size-3 opacity-60 shrink-0" aria-hidden />
                    </a>
                  ) : (
                    <span className="text-cream-muted">{shopLabel}</span>
                  )}
                  {r.matchConfidence != null ? (
                    <Badge tone={confTone}>{Math.round(conf * 100)}%</Badge>
                  ) : null}
                </div>
              </Td>
              <Td className="text-right tabular-nums text-cream-muted">
                {r.marketAvg != null && r.marketMax != null ? (
                  <span
                    title={`Средна и най-висока цена сред ${r.totalShops - (r.ourPrice != null ? 1 : 0)} конкурентни оферти`}
                  >
                    {r.marketAvg.toFixed(2)}{" "}
                    <span className="whitespace-nowrap text-cream-faint">
                      / {eur(r.marketMax)}
                    </span>
                  </span>
                ) : (
                  "—"
                )}
              </Td>
              <Td className="text-right">
                {evenMe ? (
                  <Badge tone="neutral">наравно</Badge>
                ) : undercutMe ? (
                  <Badge tone="oxblood" className="tabular-nums">
                    <Icons.arrowUp className="size-3" aria-hidden />+
                    {eur(Math.abs(diff))}
                  </Badge>
                ) : cheaperMe ? (
                  <Badge tone="success" className="tabular-nums">
                    <Icons.arrowDown className="size-3" aria-hidden />
                    {eur(-Math.abs(diff))}
                  </Badge>
                ) : (
                  <span className="text-cream-faint">—</span>
                )}
              </Td>
              <Td>
                <div className="flex flex-col gap-0.5 text-xs">
                  <TrendLine label="7д" trend={r.trend7d} />
                  <TrendLine label="30д" trend={r.trend30d} />
                </div>
              </Td>
              <Td className="text-right tabular-nums text-cream-muted">
                {r.ourRank} / {r.totalShops}
              </Td>
            </Tr>
          );
        })}
      </TBody>
    </Table>
  );
}
