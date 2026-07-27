"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import type { ReviewBatchSummary } from "@/lib/review-batches";

function relativeTime(iso: string): string {
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "току-що";
  if (m < 60) return `преди ${m} мин`;
  const h = Math.floor(m / 60);
  if (h < 24) return `преди ${h} ч`;
  const d = Math.floor(h / 24);
  return `преди ${d} д`;
}

function ProgressBar({ done, total }: { done: number; total: number }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      aria-label={`${done} от ${total} одобрени`}
      className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2"
    >
      <div
        className="h-full rounded-full bg-success transition-all duration-500"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

function BatchCard({
  batch,
  onDelete,
}: {
  batch: ReviewBatchSummary;
  onDelete: (id: string) => void;
}) {
  const [confirming, setConfirming] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const router = useRouter();
  const done = batch.total > 0 && batch.remaining === 0;

  const remove = async () => {
    setDeleting(true);
    try {
      const res = await fetch(`/api/catalog/review-batches/${batch.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      onDelete(batch.id);
      router.refresh();
    } catch {
      setDeleting(false);
      setConfirming(false);
    }
  };

  return (
    <div className="rounded-xl border border-line card-varnish p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg bg-brass/10 text-brass">
            <Icons.sheet className="size-4" />
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-[14px] font-semibold text-cream" title={batch.title}>
              {batch.title}
            </h3>
            <p className="mt-0.5 text-[11.5px] text-cream-faint">
              {batch.createdByName ? `подготвил: ${batch.createdByName} · ` : ""}
              {relativeTime(batch.createdAt)}
            </p>
          </div>
        </div>
        {done ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-success/10 px-2.5 py-1 text-[11px] font-medium text-success">
            <Icons.check className="size-3" /> Готово
          </span>
        ) : (
          <span className="shrink-0 rounded-full bg-brass/10 px-2.5 py-1 text-[11px] font-medium text-brass tabular-nums">
            {batch.remaining} остават
          </span>
        )}
      </div>

      {batch.note ? (
        <p className="mt-3 rounded-lg border border-line bg-surface-2/50 px-3 py-2 text-[12.5px] text-cream-muted">
          {batch.note}
        </p>
      ) : null}

      <div className="mt-3.5 space-y-1.5">
        <div className="flex items-center justify-between text-[12px] text-cream-muted">
          <span className="tabular-nums">
            {batch.total} {batch.total === 1 ? "продукт" : "продукта"}
          </span>
          <span className="tabular-nums text-cream-faint">
            {batch.done} одобрени
          </span>
        </div>
        <ProgressBar done={batch.done} total={batch.total} />
      </div>

      <div className="mt-4 flex items-center justify-between gap-2">
        {confirming ? (
          <div className="flex items-center gap-1.5">
            <span className="text-[12px] text-cream-muted">Изтрий?</span>
            <Button variant="danger" size="sm" onClick={remove} disabled={deleting}>
              {deleting ? <Icons.loader className="size-3.5 animate-spin" /> : "Да"}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(false)} disabled={deleting}>
              Не
            </Button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            aria-label="Изтрий партидата"
            className="grid size-9 place-items-center rounded-md text-cream-faint transition-colors hover:bg-danger/10 hover:text-danger"
          >
            <Icons.trash className="size-4" />
          </button>
        )}
        <Button asChild variant="primary" size="sm">
          <Link href={`/catalog/queue/${batch.id}`}>
            {done ? "Прегледай" : "Отвори"} <Icons.chevronRight className="size-3.5" />
          </Link>
        </Button>
      </div>
    </div>
  );
}

export function ReviewQueueList({ batches }: { batches: ReviewBatchSummary[] }) {
  // Optimistic removal so a deleted card disappears immediately (a router.refresh
  // follows to reconcile with the server).
  const [removed, setRemoved] = React.useState<Set<string>>(new Set());
  const visible = batches.filter((b) => !removed.has(b.id));

  if (visible.length === 0) {
    return (
      <div className="rounded-xl border border-line card-varnish px-6 py-16 text-center">
        <Icons.inbox className="mx-auto size-8 text-cream-faint" />
        <p className="mt-4 text-sm text-cream-muted">Няма партиди за одобрение.</p>
        <p className="mx-auto mt-1.5 max-w-sm text-[12.5px] text-cream-faint">
          Когато някой подготви продукти и натисне „Запази за Фрина“, партидата се появява тук.
        </p>
      </div>
    );
  }

  return (
    <div className={cn("grid gap-4 sm:grid-cols-2")}>
      {visible.map((b) => (
        <BatchCard
          key={b.id}
          batch={b}
          onDelete={(id) => setRemoved((s) => new Set(s).add(id))}
        />
      ))}
    </div>
  );
}
