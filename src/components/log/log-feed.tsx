"use client";

/**
 * The Дневник feed: every recorded action, newest first, in one table.
 * Client-side controls narrow the already-loaded slice (never refetch):
 *   - kind chips (Цени / Описания / Блог / Социални / Екип / Система)
 *   - a "кой" dropdown to see just one worker's actions (the multi-user view)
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
import type { ActivityEntry, ActivityKind } from "@/lib/activity-log";
import {
  RevertPriceDialog,
  type RevertTarget,
} from "@/components/log/revert-price-dialog";

type Filter = "all" | ActivityKind;

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "Всички" },
  { value: "price", label: "Цени" },
  { value: "description", label: "Описания" },
  { value: "blog", label: "Блог" },
  { value: "social", label: "Социални" },
  { value: "member", label: "Екип" },
  { value: "system", label: "Система" },
];

const KIND_LABEL: Record<ActivityKind, string> = {
  description: "Описание",
  price: "Цена",
  blog: "Блог",
  social: "Социални",
  member: "Екип",
  system: "Система",
};

const KIND_ICON: Record<ActivityKind, keyof typeof Icons> = {
  description: "pen",
  price: "coins",
  blog: "newspaper",
  social: "sparkles",
  member: "users",
  system: "activity",
};

const STATUS_BADGE: Record<
  string,
  { label: string; tone: "success" | "warning" | "danger" | "info" | "neutral" }
> = {
  pushed: { label: "приложено", tone: "success" },
  dry_run: { label: "проба", tone: "warning" },
  reverted: { label: "върнато", tone: "info" },
  failed: { label: "грешка", tone: "danger" },
  rejected: { label: "отказано", tone: "neutral" },
  published: { label: "публикувано", tone: "success" },
  done: { label: "готово", tone: "success" },
  dismissed: { label: "скрито", tone: "neutral" },
  restored: { label: "върнато", tone: "info" },
  invited: { label: "поканен", tone: "success" },
  updated: { label: "променено", tone: "info" },
  login: { label: "вход", tone: "neutral" },
};

const SYSTEM_FILTER = "__system__";

/** Compact, two-line timestamp (date over time) — shop time. Keeps the "Кога"
 *  column narrow so the whole table fits without horizontal scroll. */
function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("bg-BG", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    timeZone: "Europe/Sofia",
  });
}
function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("bg-BG", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Sofia",
  });
}

export function LogFeed({
  entries,
  liveEnabled,
}: {
  entries: ActivityEntry[];
  liveEnabled: boolean;
}) {
  const [filter, setFilter] = React.useState<Filter>("all");
  const [who, setWho] = React.useState<string>("all");
  const [revertTarget, setRevertTarget] = React.useState<RevertTarget | null>(null);
  // Entries reverted this session — hide their button before the refresh lands.
  const [revertedIds, setRevertedIds] = React.useState<string[]>([]);

  // Distinct people (+ whether any automated events exist) for the кой filter.
  const { people, hasSystem } = React.useMemo(() => {
    const m = new Map<string, string>();
    let sys = false;
    for (const e of entries) {
      if (e.actorId) m.set(e.actorId, e.actorName);
      else sys = true;
    }
    const list = [...m.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, "bg"));
    return { people: list, hasSystem: sys };
  }, [entries]);

  // Narrow by кой first, then count kinds within that slice so the chip
  // numbers reflect the selected person.
  const byWho = React.useMemo(
    () =>
      entries.filter((e) =>
        who === "all"
          ? true
          : who === SYSTEM_FILTER
            ? e.actorId == null
            : e.actorId === who,
      ),
    [entries, who],
  );

  const counts = React.useMemo(() => {
    const c: Record<Filter, number> = {
      all: byWho.length,
      price: 0,
      description: 0,
      blog: 0,
      social: 0,
      member: 0,
      system: 0,
    };
    for (const e of byWho) c[e.kind] += 1;
    return c;
  }, [byWho]);

  const visible = filter === "all" ? byWho : byWho.filter((e) => e.kind === filter);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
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
              <span className="ml-1.5 tabular-nums opacity-70">{counts[f.value]}</span>
            </button>
          ))}
        </div>

        {people.length > 0 ? (
          <label className="ml-auto flex items-center gap-2 text-xs text-cream-muted">
            <Icons.user className="size-3.5 text-cream-faint" aria-hidden />
            <span className="sr-only">Покажи действията на</span>
            <select
              value={who}
              onChange={(e) => setWho(e.target.value)}
              className="rounded-md border border-line bg-surface/40 px-2 py-1.5 text-xs text-cream hover:border-line-strong focus:border-brass focus:outline-none cursor-pointer"
            >
              <option value="all">Всички хора</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              {hasSystem ? <option value={SYSTEM_FILTER}>Система (автоматично)</option> : null}
            </select>
          </label>
        ) : null}
      </div>

      <Card>
        <CardContent className="pt-6">
          {visible.length === 0 ? (
            <EmptyState
              icon={Icons.clock}
              title={
                entries.length === 0
                  ? "Все още няма записани действия"
                  : "Няма действия за този филтър"
              }
              description={
                entries.length === 0
                  ? "Когато някой одобри описание или цена, публикува, влезе в таблото или пусне проверка, действието се появява тук — с името на човека, който го е направил."
                  : "Избери друг филтър или човек, за да видиш останалите записи."
              }
            />
          ) : (
            <Table className="[&_td]:px-2 [&_th]:px-2">
              <THead>
                <tr>
                  <Th>Кога</Th>
                  <Th>Кой</Th>
                  <Th>Какво</Th>
                  <Th>Преди → След</Th>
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
                  const isSystem = entry.actorId == null;
                  return (
                    <Tr key={entry.id}>
                      <Td className="whitespace-nowrap text-xs text-cream-muted tabular-nums">
                        <div>{formatDate(entry.at)}</div>
                        <div className="text-cream-faint">{formatTime(entry.at)}</div>
                      </Td>
                      <Td className="whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {isSystem ? (
                            <Icons.activity className="size-3.5 text-cream-faint shrink-0" aria-hidden />
                          ) : (
                            <Icons.user className="size-3.5 text-cream-faint shrink-0" aria-hidden />
                          )}
                          <div className="min-w-0">
                            <div className="text-xs text-cream truncate max-w-[10rem]">
                              {entry.actorName}
                            </div>
                            {entry.actorRole === "owner" ? (
                              <div className="text-[10px] text-brass/80">собственик</div>
                            ) : isSystem ? (
                              <div className="text-[10px] text-cream-faint">автоматично</div>
                            ) : null}
                          </div>
                        </div>
                      </Td>
                      <Td>
                        <div className="flex items-start gap-2 min-w-0 max-w-[13rem]">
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
                            </span>
                          </div>
                        </div>
                      </Td>
                      <Td>
                        {entry.kind === "price" ? (
                          <span className="whitespace-nowrap text-sm tabular-nums">
                            <span className="text-cream-faint">{entry.before ?? "—"}</span>
                            <span className="mx-1.5 text-cream-faint" aria-hidden>
                              →
                            </span>
                            <span className="text-cream">{entry.after ?? "—"}</span>
                          </span>
                        ) : entry.before || entry.after ? (
                          <div className="max-w-[12rem] text-xs leading-relaxed">
                            {entry.before ? (
                              <p className="truncate text-cream-faint" title={entry.before}>
                                {entry.before}
                              </p>
                            ) : null}
                            <p className="truncate text-cream-muted" title={entry.after ?? undefined}>
                              {entry.before ? (
                                <span className="mr-1 text-cream-faint" aria-hidden>
                                  →
                                </span>
                              ) : null}
                              {entry.after ?? "—"}
                            </p>
                          </div>
                        ) : (
                          <span className="text-cream-faint">—</span>
                        )}
                      </Td>
                      <Td>
                        <div className="flex flex-col items-start gap-1">
                          <Badge tone={status.tone}>{status.label}</Badge>
                          {entry.mode ? (
                            <ModeBadge live={entry.mode === "на живо"} />
                          ) : null}
                        </div>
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
                                previousPriceEur: entry.priceRevert!.previousPriceEur,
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
