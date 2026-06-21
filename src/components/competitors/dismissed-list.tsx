"use client";

/**
 * "Скрити предложения (N)" — the collapsed register of dismissed (product,
 * shop) pairs, rendered right under the suggestion queue. Design principle:
 * nothing disappears silently — every "Отхвърли" stays visible here with its
 * date and reason, and "Върни" puts the pair back into the engine.
 *
 * The server page loads the rows (defensive: empty set while db/030 isn't
 * applied, so this whole card simply doesn't render).
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { Table, THead, Tr, Th, TBody, Td } from "@/components/ui/table";
import type { PriceDismissal } from "@/lib/competitors";

/** "12 юни 2026" from an ISO timestamp. */
function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("bg-BG", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export function DismissedList({ rows }: { rows: PriceDismissal[] }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busyKey, setBusyKey] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const bodyId = "dismissed-list-body";

  if (rows.length === 0) return null;

  const restore = async (row: PriceDismissal) => {
    const key = `${row.productId}:${row.shopId}`;
    if (busyKey) return;
    setBusyKey(key);
    setError(null);
    try {
      const res = await fetch("/api/competitors/dismiss", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          product_id: row.productId,
          shop_id: row.shopId,
          restore: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 503) {
        setError("Функцията очаква активиране от техническия екип.");
        return;
      }
      if (!res.ok) {
        throw new Error(data.error ?? "Връщането не успя. Опитай отново.");
      }
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <Card>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={bodyId}
        className="flex w-full items-center justify-between gap-4 px-6 py-4 text-left cursor-pointer group"
      >
        <div className="flex items-center gap-3 min-w-0">
          <Icons.eyeOff className="size-4 text-cream-faint shrink-0" aria-hidden />
          <span className="display text-base font-medium text-cream tracking-tight">
            Скрити предложения ({rows.length})
          </span>
          <span className="hidden sm:inline text-xs text-cream-faint">
            отхвърлени двойки продукт–магазин; връщат се по всяко време
          </span>
        </div>
        <Icons.chevronDown
          className={`size-4 text-cream-faint transition-transform group-hover:text-cream ${open ? "rotate-180" : ""}`}
          aria-hidden
        />
      </button>

      {open ? (
        <CardContent id={bodyId} className="pt-0">
          <Table>
            <THead>
              <Tr>
                <Th>Продукт</Th>
                <Th>Магазин</Th>
                <Th className="hidden sm:table-cell">Скрито на</Th>
                <Th className="hidden sm:table-cell">Причина</Th>
                <Th className="text-right">Действие</Th>
              </Tr>
            </THead>
            <TBody>
              {rows.map((r) => {
                const key = `${r.productId}:${r.shopId}`;
                return (
                  <Tr key={key}>
                    <Td className="max-w-[20rem]">
                      <div className="flex items-center gap-2 min-w-0">
                        {r.productUrl ? (
                          <a
                            href={r.productUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Отвори ${r.productName} в drinkbring.com`}
                            title="Отвори в drinkbring.com"
                            className="text-cream hover:text-brass underline-offset-2 hover:underline inline-flex items-center gap-1 min-w-0"
                          >
                            <span className="line-clamp-1">{r.productName}</span>
                            <Icons.external
                              className="size-3 opacity-60 shrink-0"
                              aria-hidden
                            />
                          </a>
                        ) : (
                          <span className="text-cream line-clamp-1">
                            {r.productName}
                          </span>
                        )}
                        {r.kind === "wrong_match" ? (
                          <Badge tone="oxblood" className="shrink-0">
                            грешно съвпадение
                          </Badge>
                        ) : null}
                      </div>
                    </Td>
                    <Td className="text-cream-muted">{r.shopName}</Td>
                    <Td className="hidden sm:table-cell text-cream-muted whitespace-nowrap">
                      {formatDate(r.dismissedAt)}
                    </Td>
                    <Td className="hidden sm:table-cell max-w-[16rem]">
                      {r.reason ? (
                        <span className="text-xs text-cream-muted line-clamp-2">
                          {r.reason}
                        </span>
                      ) : (
                        <span className="text-cream-faint">—</span>
                      )}
                    </Td>
                    <Td className="text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => restore(r)}
                        disabled={busyKey != null}
                        aria-label={`Върни предложението за ${r.productName} от ${r.shopName}`}
                      >
                        {busyKey === key ? (
                          <Icons.loader className="animate-spin" />
                        ) : (
                          <Icons.refresh />
                        )}
                        Върни
                      </Button>
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
          {error ? (
            <p role="alert" className="mt-3 text-xs text-danger">
              {error}
            </p>
          ) : null}
        </CardContent>
      ) : null}
    </Card>
  );
}
