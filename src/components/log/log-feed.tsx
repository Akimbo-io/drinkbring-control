"use client";

/**
 * The Дневник feed: every recorded action, newest first, told as a
 * chronological narrative grouped by day (a serif date header + a vertical
 * timeline of entries with colored node dots).
 *
 * Client-side controls narrow the already-loaded slice (never refetch):
 *   - kind segment (Цени / Описания / Блог / Социални / Екип / Система)
 *   - a "кой" dropdown to see just one worker's actions (the multi-user view)
 *
 * Each entry: a mono timestamp, a one-line narrated action (actor + what
 * happened), a faint detail sub-line, a status Badge, optional before→after,
 * an optional "Виж детайли" link and the price-revert action.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty";
import { Icons } from "@/components/ui/icons";
import { ModeBadge } from "@/components/ui/mode-badge";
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

/** Node-dot color on the timeline spine, by entry kind.
 *  oxblood = prices, success = system/automation, brass = catalog/content. */
const KIND_DOT: Record<ActivityKind, string> = {
  price: "bg-oxblood",
  system: "bg-success",
  description: "bg-brass",
  blog: "bg-brass",
  social: "bg-brass",
  member: "bg-brass",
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
  generated: { label: "генерирано", tone: "success" },
  created: { label: "създадено", tone: "success" },
  uploaded: { label: "качено", tone: "success" },
  deleted: { label: "изтрито", tone: "neutral" },
  synced: { label: "синхронизирано", tone: "info" },
};

/** Status icon paired with the badge text (status by icon+text, not color alone). */
const STATUS_ICON: Record<string, keyof typeof Icons> = {
  pushed: "check",
  dry_run: "shield",
  reverted: "refresh",
  failed: "x",
  rejected: "x",
  published: "check",
  done: "check",
  dismissed: "eyeOff",
  restored: "refresh",
  invited: "send",
  updated: "edit",
  login: "user",
  generated: "sparkles",
  created: "check",
  uploaded: "check",
  deleted: "x",
  synced: "refresh",
};

const SYSTEM_FILTER = "__system__";

/** Shop-time (Europe/Sofia) timestamp, "HH:MM", for the timeline rail. */
function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("bg-BG", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Sofia",
  });
}

/** Stable shop-time calendar key (YYYY-MM-DD) used to bucket entries by day. */
function dayKey(iso: string): string {
  // en-CA renders ISO-style YYYY-MM-DD; pin to the shop's timezone.
  return new Date(iso).toLocaleDateString("en-CA", {
    timeZone: "Europe/Sofia",
  });
}

const todayKey = () => dayKey(new Date().toISOString());
const yesterdayKey = () =>
  dayKey(new Date(Date.now() - 86_400_000).toISOString());

/** Serif day heading: "Днес" / "Вчера" + the spelled-out date as a faint tail. */
function dayHeading(key: string): { lead: string; tail: string } {
  const t = todayKey();
  const y = yesterdayKey();
  const longDate = new Date(key + "T00:00:00").toLocaleDateString("bg-BG", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  if (key === t) return { lead: "Днес", tail: longDate };
  if (key === y) return { lead: "Вчера", tail: longDate };
  // Other days: capitalise the weekday-led date as the heading itself.
  const cap = longDate.charAt(0).toUpperCase() + longDate.slice(1);
  return { lead: cap, tail: "" };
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
  // Entries reverted this session (hide their button before the refresh lands).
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

  // Narrow by кой first, then count kinds within that slice so the segment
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

  // Group the visible slice into ordered day buckets (entries already arrive
  // newest-first, so both the day order and the within-day order are preserved).
  const days = React.useMemo(() => {
    const groups: { key: string; entries: ActivityEntry[] }[] = [];
    const index = new Map<string, ActivityEntry[]>();
    for (const e of visible) {
      const k = dayKey(e.at);
      let bucket = index.get(k);
      if (!bucket) {
        bucket = [];
        index.set(k, bucket);
        groups.push({ key: k, entries: bucket });
      }
      bucket.push(e);
    }
    return groups;
  }, [visible]);

  return (
    <section className="space-y-5">
      {/* Toolbar: segmented kind filter + the "кой" worker picker. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div
          className="inline-flex flex-wrap gap-0.5 rounded-[10px] border border-line bg-surface p-[3px]"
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
                "inline-flex min-h-10 items-center gap-1.5 rounded-[7px] px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer lg:min-h-0",
                filter === f.value
                  ? "bg-cream font-semibold text-white"
                  : "text-cream-muted hover:text-cream",
              )}
            >
              {f.label}
              <span
                className={cn(
                  "font-mono text-[10px] tabular-nums",
                  filter === f.value ? "text-white/65" : "text-cream-faint",
                )}
              >
                {counts[f.value]}
              </span>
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
              className="min-h-10 rounded-md border border-line bg-surface/40 px-2 py-1.5 text-xs text-cream hover:border-line-strong focus:border-brass focus:outline-none cursor-pointer lg:min-h-0"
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

      {visible.length === 0 ? (
        <Card>
          <CardContent className="pt-6">
            <EmptyState
              icon={Icons.clock}
              title={
                entries.length === 0
                  ? "Все още няма записани действия"
                  : "Няма действия за този филтър"
              }
              description={
                entries.length === 0
                  ? "Когато някой одобри описание или цена, публикува, влезе в таблото или пусне проверка, действието се появява тук · с името на човека, който го е направил."
                  : "Избери друг филтър или човек, за да видиш останалите записи."
              }
            />
          </CardContent>
        </Card>
      ) : (
        days.map((day) => {
          const { lead, tail } = dayHeading(day.key);
          const waiting = day.entries.filter(
            (e) => e.revertable && e.priceRevert && !revertedIds.includes(e.id),
          ).length;
          return (
            <section
              key={day.key}
              aria-label={`${lead}${tail ? ` · ${tail}` : ""}`}
              className="space-y-1"
            >
              {/* Serif day header + faint summary line. */}
              <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1 pb-2.5">
                <h2 className="display text-lg font-medium tracking-tight text-cream">
                  {lead}
                  {tail ? (
                    <span className="font-normal text-cream-muted"> · {tail}</span>
                  ) : null}
                </h2>
                <span className="text-xs text-cream-faint tabular-nums">
                  {day.entries.length}{" "}
                  {day.entries.length === 1 ? "действие" : "действия"}
                  {waiting > 0 ? (
                    <>
                      <span className="mx-1.5" aria-hidden>
                        ·
                      </span>
                      <span className="text-oxblood-strong">
                        {waiting} {waiting === 1 ? "чака" : "чакат"} теб
                      </span>
                    </>
                  ) : null}
                </span>
              </div>

              {/* The vertical timeline: a left spine + colored node dots. */}
              <ol className="relative ml-1.5 space-y-5 border-l border-line pl-6">
                {day.entries.map((entry) => {
                  const KindIcon = Icons[KIND_ICON[entry.kind]];
                  const status = STATUS_BADGE[entry.status] ?? {
                    label: entry.status,
                    tone: "neutral" as const,
                  };
                  const StatusIcon = Icons[STATUS_ICON[entry.status] ?? "info"];
                  const reverted = revertedIds.includes(entry.id);
                  const isSystem = entry.actorId == null;

                  // before→after detail, kept honest: price gets the arrow form,
                  // text changes get a one-line after-snippet, otherwise nothing.
                  let detail: React.ReactNode = null;
                  if (entry.kind === "price" && (entry.before || entry.after)) {
                    detail = (
                      // Wraps instead of nowrap: price-kind rows can carry a text
                      // "after" („Маркирано като грешно съвпадение: …“) that pushed
                      // the log 81 px past a 390 px phone screen.
                      <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5 tabular-nums [overflow-wrap:anywhere]">
                        <span className="text-cream-faint line-through">
                          {entry.before ?? "?"}
                        </span>
                        <Icons.arrowRight
                          className="size-3 text-gold"
                          aria-hidden
                        />
                        <span className="font-medium text-cream">
                          {entry.after ?? "?"}
                        </span>
                      </span>
                    );
                  } else if (entry.after) {
                    detail = (
                      <span
                        className="min-w-0 line-clamp-2 text-cream-faint sm:line-clamp-1"
                        title={entry.after}
                      >
                        {entry.after}
                      </span>
                    );
                  }

                  return (
                    <li key={entry.id} className="relative">
                      {/* Node dot, colored by kind, sitting on the spine. */}
                      <span
                        aria-hidden
                        className={cn(
                          "absolute -left-[27.5px] top-1.5 size-[11px] rounded-full ring-4 ring-ink",
                          KIND_DOT[entry.kind],
                        )}
                      />
                      <div className="flex items-baseline gap-3">
                        <time
                          dateTime={entry.at}
                          className="w-11 shrink-0 pt-px font-mono text-[11px] tabular-nums text-cream-faint"
                        >
                          {formatTime(entry.at)}
                        </time>
                        <div className="min-w-0 flex-1">
                          {/* Narrated one-liner: actor + what happened. */}
                          <p className="text-sm leading-snug text-cream">
                            <span
                              className={cn(
                                "font-semibold",
                                isSystem ? "text-cream-muted" : "text-brass",
                              )}
                            >
                              {entry.actorName}
                            </span>
                            {entry.actorRole === "owner" ? (
                              <span className="ml-1.5 text-[10px] text-brass/80">
                                собственик
                              </span>
                            ) : isSystem ? (
                              <span className="ml-1.5 text-[10px] text-cream-faint">
                                автоматично
                              </span>
                            ) : null}{" "}
                            <span className="inline-flex items-center gap-1 align-baseline">
                              <KindIcon
                                className="size-3.5 shrink-0 text-cream-faint"
                                aria-hidden
                              />
                              {entry.url ? (
                                <a
                                  href={entry.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-cream underline-offset-2 hover:text-brass hover:underline"
                                  title={entry.title}
                                >
                                  {entry.title}
                                </a>
                              ) : (
                                <span title={entry.title}>{entry.title}</span>
                              )}
                            </span>
                          </p>

                          {/* Faint detail sub-line: status + change + extras. */}
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-cream-faint">
                            <Badge tone={status.tone}>
                              <StatusIcon className="size-3" aria-hidden />
                              {status.label}
                            </Badge>
                            {entry.mode ? (
                              <ModeBadge live={entry.mode === "на живо"} />
                            ) : null}
                            <span className="text-[11px] text-cream-faint">
                              {KIND_LABEL[entry.kind]}
                            </span>
                            {detail ? (
                              <>
                                <span aria-hidden className="text-cream-faint/60">
                                  ·
                                </span>
                                {detail}
                              </>
                            ) : null}
                            {entry.url ? (
                              <a
                                href={entry.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 py-2.5 -my-2.5 font-medium text-brass underline-offset-2 hover:underline"
                              >
                                Виж детайли
                                <Icons.chevronRight className="size-3" aria-hidden />
                              </a>
                            ) : null}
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
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          );
        })
      )}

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
