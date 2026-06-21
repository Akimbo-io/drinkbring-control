"use client";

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
import { EmptyState } from "@/components/ui/empty";
import { PushModal } from "@/components/catalog/push-modal";

export type PushPanelProduct = {
  cloudcart_id: number;
  name: string;
  url: string;
  ai_enriched_at: string | null;
  cloudcart_pushed_at: string | null;
  /** Operator approval stamp (db/029); null before that migration is applied. */
  approved_at: string | null;
};

/**
 * An approval counts only while it's current — if the AI re-enriched the text
 * AFTER the operator approved, the row needs a fresh review.
 */
function isApproved(p: PushPanelProduct): boolean {
  if (!p.approved_at) return false;
  if (!p.ai_enriched_at) return true;
  return (
    new Date(p.approved_at).getTime() >= new Date(p.ai_enriched_at).getTime()
  );
}

/** How many rows we reveal at a time. */
const PAGE_STEP = 10;

/** Two-letter initials for the row thumbnail, from the product name. */
function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "··";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/**
 * Deterministic muted tint for a thumbnail, derived from the product name so a
 * product always gets the same swatch. No fabricated data — purely cosmetic.
 */
function tint(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360} 28% 32%)`;
}

/** Best-effort "обновено" timestamp for a row, from real stamps only. */
function updatedAt(p: PushPanelProduct): string | null {
  return p.approved_at ?? p.ai_enriched_at ?? p.cloudcart_pushed_at ?? null;
}

function relTime(iso: string | null): string | null {
  if (!iso) return null;
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "току-що";
  if (m < 60) return `преди ${m} мин`;
  const h = Math.floor(m / 60);
  if (h < 24) return `преди ${h} ч`;
  return `преди ${Math.floor(h / 24)} д`;
}

export function PushPanel({
  products,
  pendingCount,
  approvedCount,
  liveEnabled,
}: {
  products: PushPanelProduct[];
  /** Real queue size in the database (may exceed the loaded rows). */
  pendingCount: number;
  /** How many of those already carry an operator approval (db/029; 0 before). */
  approvedCount: number;
  liveEnabled: boolean;
}) {
  const [query, setQuery] = React.useState("");
  const [visibleCount, setVisibleCount] = React.useState(PAGE_STEP);
  // Snapshot of the queue taken when the review starts, so live refreshes
  // can't shift indices under the operator mid-conveyor.
  const [session, setSession] = React.useState<{
    queue: PushPanelProduct[];
    index: number;
  } | null>(null);

  // Approved rows sink to the bottom; within each group the server order
  // (newest AI text first) is preserved — Array.sort is stable.
  const sorted = React.useMemo(
    () =>
      [...products].sort(
        (a, b) => Number(isApproved(a)) - Number(isApproved(b)),
      ),
    [products],
  );

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        String(p.cloudcart_id).includes(q),
    );
  }, [sorted, query]);

  const unapprovedCount = Math.max(0, pendingCount - approvedCount);

  const visible = filtered.slice(0, visibleCount);
  const remaining = filtered.length - visible.length;

  const startReview = (index: number) => {
    if (filtered.length === 0) return;
    setSession({ queue: filtered, index });
  };

  return (
    <>
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              Готови за качване
              <ModeBadge live={liveEnabled} />
            </CardTitle>
            <CardDescription>
              <span className="font-medium text-cream tabular-nums">
                {unapprovedCount === 1
                  ? "1 продукт чака преглед."
                  : `${unapprovedCount.toLocaleString("bg-BG")} чакат преглед.`}
              </span>{" "}
              {approvedCount > 0 ? (
                <span className="text-success tabular-nums">
                  {approvedCount === 1
                    ? "1 одобрен"
                    : `${approvedCount.toLocaleString("bg-BG")} одобрени`}
                  {liveEnabled ? "." : " (чакат включване на качването)."}
                </span>
              ) : null}{" "}
              Преглеждаш ги един по един, AI описанието отива в drinkbring.com
              само след натискане на „Одобри и качи“, никога автоматично.
            </CardDescription>
          </div>
          <Icons.send className="text-brass size-5" />
        </CardHeader>
        <CardContent className="pt-0 space-y-3">
          {products.length === 0 ? (
            <EmptyState
              icon={Icons.check}
              title="Няма чакащи продукти"
              description="Когато AI напише ново описание, продуктът ще се появи тук за преглед."
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[220px]">
                  <Icons.search
                    aria-hidden
                    className="size-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-cream-faint pointer-events-none"
                  />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setVisibleCount(PAGE_STEP);
                    }}
                    aria-label="Търси в чакащите по име или номер на продукт"
                    placeholder="Търси по име или номер"
                    className="h-8 w-full rounded-md border border-line bg-ink-2 pl-7 pr-2 text-xs text-cream placeholder:text-cream-faint focus:border-brass focus:outline-none"
                  />
                </div>
                <Button
                  size="sm"
                  onClick={() => {
                    // Conveyor begins at the first UNapproved row (approved
                    // ones are sorted to the back and don't need re-review).
                    const first = filtered.findIndex((p) => !isApproved(p));
                    startReview(first === -1 ? 0 : first);
                  }}
                  disabled={filtered.length === 0}
                >
                  <Icons.play /> Започни прегледа
                </Button>
              </div>

              {filtered.length === 0 ? (
                <p className="py-6 text-center text-xs text-cream-faint">
                  Нищо не съвпада с търсенето.
                </p>
              ) : (
                <>
                  <div className="max-h-[26rem] overflow-y-auto rounded-md border border-line/60">
                    <div className="divide-y divide-line/60">
                      {visible.map((p, i) => {
                        const approved = isApproved(p);
                        const when = relTime(updatedAt(p));
                        return (
                          <div
                            key={p.cloudcart_id}
                            className="group flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-surface-2/60"
                          >
                            {/* thumb tint + initials (cosmetic, derived from name) */}
                            <span
                              aria-hidden
                              className="flex size-9 shrink-0 items-center justify-center rounded-md text-[11px] font-semibold tracking-wide text-cream/90"
                              style={{ backgroundColor: tint(p.name) }}
                            >
                              {initials(p.name)}
                            </span>

                            <div className="min-w-0 flex-1">
                              <a
                                href={p.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center gap-1.5 min-w-0 text-sm font-medium text-cream hover:text-brass transition-colors"
                              >
                                <span className="truncate">{p.name}</span>
                                <Icons.external
                                  aria-hidden
                                  className="size-3 shrink-0 text-cream-faint"
                                />
                                <span className="sr-only">
                                  отвори страницата в drinkbring.com (нов раздел)
                                </span>
                              </a>
                              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-cream-faint">
                                <span className="font-mono tabular-nums">
                                  CloudCart #{p.cloudcart_id}
                                </span>
                                {when ? (
                                  <span className="tabular-nums">
                                    · обновено {when}
                                  </span>
                                ) : null}
                              </div>
                            </div>

                            {/* status badge — icon+text, never colour alone */}
                            <div className="hidden shrink-0 sm:block">
                              {approved ? (
                                <Badge tone="success">
                                  <Icons.check className="size-3" />
                                  {liveEnabled ? "Одобрено" : "Одобрено · чака"}
                                </Badge>
                              ) : p.cloudcart_pushed_at ? (
                                <Badge tone="warning">
                                  <Icons.refresh className="size-3" />
                                  Пренаписано
                                </Badge>
                              ) : (
                                <Badge tone="brass">
                                  <Icons.sparkles className="size-3" />
                                  За одобрение
                                </Badge>
                              )}
                            </div>

                            <Button
                              size="sm"
                              variant="secondary"
                              className="shrink-0"
                              onClick={() => startReview(i)}
                            >
                              <Icons.eye /> Прегледай
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {remaining > 0 ? (
                    <div className="flex justify-center">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setVisibleCount((c) => c + PAGE_STEP)}
                      >
                        Покажи още {Math.min(PAGE_STEP, remaining)} (остават{" "}
                        {remaining})
                      </Button>
                    </div>
                  ) : null}

                  {pendingCount > products.length && query.trim() === "" ? (
                    <p className="text-[11px] text-cream-faint text-center">
                      Заредени са първите {products.length} от опашката,
                      останалите идват на свой ред след тях.
                    </p>
                  ) : null}
                </>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {session ? (
        <PushModal
          queue={session.queue}
          index={session.index}
          liveEnabled={liveEnabled}
          onNavigate={(index) =>
            setSession((s) => (s ? { ...s, index } : s))
          }
          onClose={() => setSession(null)}
        />
      ) : null}
    </>
  );
}
