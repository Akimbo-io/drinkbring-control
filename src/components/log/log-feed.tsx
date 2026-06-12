"use client";

/**
 * The Дневник feed: client-side filter chips over the merged audit entries
 * the server page loaded, rendered as one table. Filtering only narrows the
 * already-loaded slice — it never refetches.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty";
import { Icons } from "@/components/ui/icons";
import { ModeBadge } from "@/components/ui/mode-badge";
import { Table, THead, TBody, Tr, Th, Td } from "@/components/ui/table";
import type { AuditEntry, AuditKind, AuditStatus } from "@/lib/audit-log";
import {
  RevertPriceDialog,
  type RevertTarget,
} from "@/components/log/revert-price-dialog";

type Filter = "all" | AuditKind;

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "Всички" },
  { value: "description", label: "Описания" },
  { value: "price", label: "Цени" },
  { value: "blog", label: "Блог" },
  { value: "social", label: "Социални" },
];

const KIND_LABEL: Record<AuditKind, string> = {
  description: "Описание",
  price: "Цена",
  blog: "Блог",
  social: "Социални",
};

const KIND_ICON: Record<AuditKind, keyof typeof Icons> = {
  description: "pen",
  price: "coins",
  blog: "newspaper",
  social: "sparkles",
};

const STATUS_BADGE: Record<
  AuditStatus,
  { label: string; tone: "success" | "warning" | "danger" | "info" | "neutral" }
> = {
  pushed: { label: "приложено", tone: "success" },
  dry_run: { label: "проба", tone: "warning" },
  reverted: { label: "върнато", tone: "info" },
  failed: { label: "грешка", tone: "danger" },
  rejected: { label: "отказано", tone: "neutral" },
  published: { label: "публикувано", tone: "success" },
};

/** "13 юни 2026 г., 14:05" — shop time, like the rest of the dashboard. */
function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString("bg-BG", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Sofia",
  });
}

export function LogFeed({
  entries,
  liveEnabled,
}: {
  entries: AuditEntry[];
  liveEnabled: boolean;
}) {
  const [filter, setFilter] = React.useState<Filter>("all");
  const [revertTarget, setRevertTarget] = React.useState<RevertTarget | null>(null);
  // Entries reverted this session — hide their button before the refresh lands.
  const [revertedIds, setRevertedIds] = React.useState<string[]>([]);

  const visible =
    filter === "all" ? entries : entries.filter((e) => e.kind === filter);

  const counts = React.useMemo(() => {
    const c: Record<Filter, number> = {
      all: entries.length,
      description: 0,
      price: 0,
      blog: 0,
      social: 0,
    };
    for (const e of entries) c[e.kind] += 1;
    return c;
  }, [entries]);

  return (
    <section className="space-y-4">
      <div
        className="flex flex-wrap gap-2"
        role="group"
        aria-label="Филтър по вид промяна"
      >
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            onClick={() => setFilter(f.value)}
            aria-pressed={filter === f.value}
            className={cn(
              "rounded-full border px-3 py-1.5 text-xs transition-colors cursor-pointer",
              filter === f.value
                ? "border-brass/60 bg-brass/10 text-brass"
                : "border-line bg-surface/40 text-cream-muted hover:border-line-strong",
            )}
          >
            {f.label}
            <span className="ml-1.5 tabular-nums opacity-70">
              {counts[f.value]}
            </span>
          </button>
        ))}
      </div>

      <Card>
        <CardContent className="pt-6">
          {visible.length === 0 ? (
            <EmptyState
              icon={Icons.clock}
              title={
                entries.length === 0
                  ? "Все още няма записани промени"
                  : "Няма промени от този вид"
              }
              description={
                entries.length === 0
                  ? "Когато някой одобри описание, цена или публикация, действието се появява тук с предишната стойност."
                  : "Избери друг филтър, за да видиш останалите записи."
              }
            />
          ) : (
            <Table>
              <THead>
                <tr>
                  <Th>Кога</Th>
                  <Th>Какво</Th>
                  <Th>Преди → След</Th>
                  <Th>Режим</Th>
                  <Th>Статус</Th>
                  <Th>
                    <span className="sr-only">Действия</span>
                  </Th>
                </tr>
              </THead>
              <TBody>
                {visible.map((entry) => {
                  const KindIcon = Icons[KIND_ICON[entry.kind]];
                  const status = STATUS_BADGE[entry.status] ?? {
                    label: entry.status,
                    tone: "neutral" as const,
                  };
                  const reverted = revertedIds.includes(entry.id);
                  return (
                    <Tr key={entry.id}>
                      <Td className="whitespace-nowrap text-xs text-cream-muted">
                        {formatWhen(entry.at)}
                      </Td>
                      <Td>
                        <div className="flex items-start gap-2 min-w-0 max-w-xs">
                          <KindIcon
                            className="mt-0.5 size-3.5 shrink-0 text-brass"
                            aria-hidden
                          />
                          <div className="min-w-0">
                            {entry.url ? (
                              <a
                                href={entry.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="block truncate text-sm text-cream hover:text-brass underline-offset-2 hover:underline"
                                title={entry.title}
                              >
                                {entry.title}
                              </a>
                            ) : (
                              <span
                                className="block truncate text-sm text-cream"
                                title={entry.title}
                              >
                                {entry.title}
                              </span>
                            )}
                            <span className="text-[11px] text-cream-faint">
                              {KIND_LABEL[entry.kind]}
                              {entry.actor ? ` · ${entry.actor}` : ""}
                            </span>
                          </div>
                        </div>
                      </Td>
                      <Td>
                        {entry.kind === "price" ? (
                          <span className="whitespace-nowrap text-sm tabular-nums">
                            <span className="text-cream-faint">
                              {entry.before ?? "—"}
                            </span>
                            <span className="mx-1.5 text-cream-faint" aria-hidden>
                              →
                            </span>
                            <span className="text-cream">{entry.after ?? "—"}</span>
                          </span>
                        ) : (
                          <div className="max-w-sm text-xs leading-relaxed">
                            {entry.before ? (
                              <p
                                className="truncate text-cream-faint"
                                title={entry.before}
                              >
                                {entry.before}
                              </p>
                            ) : null}
                            <p
                              className="truncate text-cream-muted"
                              title={entry.after ?? undefined}
                            >
                              {entry.before ? (
                                <span className="mr-1 text-cream-faint" aria-hidden>
                                  →
                                </span>
                              ) : null}
                              {entry.after ?? "—"}
                            </p>
                          </div>
                        )}
                      </Td>
                      <Td>
                        <ModeBadge live={entry.mode === "на живо"} />
                      </Td>
                      <Td>
                        <Badge tone={status.tone}>{status.label}</Badge>
                      </Td>
                      <Td className="text-right">
                        {entry.revertable && entry.priceRevert && !reverted ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setRevertTarget({
                                entryId: entry.id,
                                title: entry.title,
                                url: entry.url,
                                cloudcartId: entry.priceRevert!.cloudcartId,
                                variantId: entry.priceRevert!.variantId,
                                previousPriceEur:
                                  entry.priceRevert!.previousPriceEur,
                                pushedPriceEur: entry.priceRevert!.pushedPriceEur,
                              })
                            }
                          >
                            <Icons.refresh aria-hidden />
                            Върни {entry.priceRevert.previousPriceEur.toFixed(2)} €
                          </Button>
                        ) : null}
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {revertTarget ? (
        <RevertPriceDialog
          target={revertTarget}
          liveEnabled={liveEnabled}
          onDone={(entryId) =>
            setRevertedIds((prev) =>
              prev.includes(entryId) ? prev : [...prev, entryId],
            )
          }
          onClose={() => setRevertTarget(null)}
        />
      ) : null}
    </section>
  );
}
