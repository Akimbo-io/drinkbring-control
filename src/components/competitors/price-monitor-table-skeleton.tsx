import * as React from "react";
import { Table, THead, Tr, Th, TBody, Td } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Loading state for the Ценови монитор table. Same column order, alignment and
 * wrapper as PriceMonitor's real table, so swapping it in while a new stage
 * loads does not shift the layout (skeleton dimensions match the content).
 */
export function PriceMonitorTableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div
      role="status"
      aria-label="Зарежда сравнението на цените"
      className="overflow-hidden rounded-xl border border-line bg-surface card-varnish"
    >
      <Table>
        <THead>
          <Tr>
            <Th scope="col">Продукт</Th>
            <Th scope="col" className="text-right">
              Нашата цена
            </Th>
            <Th scope="col" className="text-right">
              Най-ниска у конкурент
            </Th>
            <Th scope="col" className="hidden md:table-cell">Магазин</Th>
            <Th scope="col" className="hidden text-center md:table-cell">
              Съвпадение
            </Th>
            <Th scope="col" className="hidden text-right md:table-cell">
              Пазар ср·макс
            </Th>
            <Th scope="col" className="text-right">
              Разлика
            </Th>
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
          {Array.from({ length: rows }).map((_, i) => (
            <Tr key={i}>
              {/* 1 · Продукт: 34px rounded-lg thumb (matches ProductThumb) + name + sku */}
              <Td>
                <div className="flex items-center gap-3">
                  <Skeleton className="size-[34px] shrink-0 rounded-lg" />
                  <div className="min-w-0 space-y-1.5">
                    <Skeleton className="h-3.5 w-40 rounded" />
                    <Skeleton className="h-2.5 w-20 rounded" />
                  </div>
                </div>
              </Td>
              {/* 2 · Нашата цена */}
              <Td className="text-right">
                <Skeleton className="ml-auto h-3.5 w-14 rounded" />
              </Td>
              {/* 3 · Най-ниска у конкурент */}
              <Td className="text-right">
                <Skeleton className="ml-auto h-3.5 w-14 rounded" />
                <Skeleton className="ml-auto mt-1 h-2.5 w-16 rounded md:hidden" />
              </Td>
              {/* 4 · Магазин */}
              <Td className="hidden md:table-cell">
                <Skeleton className="h-3 w-24 rounded" />
              </Td>
              {/* 5 · Съвпадение (pill badge) */}
              <Td className="hidden text-center md:table-cell">
                <Skeleton className="mx-auto h-5 w-12 rounded-full" />
              </Td>
              {/* 6 · Пазар ср·макс (mono) */}
              <Td className="hidden text-right md:table-cell">
                <Skeleton className="ml-auto h-3 w-20 rounded" />
              </Td>
              {/* 7 · Разлика */}
              <Td className="text-right">
                <Skeleton className="ml-auto h-5 w-16 rounded-md" />
              </Td>
              {/* 8 · Тренд 7 дни (sparkline) */}
              <Td className="hidden md:table-cell">
                <Skeleton className="h-6 w-20 rounded" />
              </Td>
              {/* 9 · Позиция */}
              <Td className="hidden text-right md:table-cell">
                <Skeleton className="ml-auto h-3.5 w-12 rounded" />
              </Td>
              {/* 10 · Действие (pill button) */}
              <Td className="text-right">
                <Skeleton className="ml-auto h-8 w-24 rounded-md" />
              </Td>
            </Tr>
          ))}
        </TBody>
      </Table>
      <span className="sr-only">Зарежда сравнението на цените…</span>
    </div>
  );
}
