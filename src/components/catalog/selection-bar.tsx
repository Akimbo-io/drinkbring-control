"use client";

/**
 * The dark bulk-selection bar (.selbar) from the 02 · Таблица mockup.
 *
 * Rendered as the app's dark-ink-on-paper inversion (bg cream / text ink) so it
 * re-skins from globals.css with the rest of the app — no literal mockup hexes.
 *
 * IMPORTANT honesty note about "Одобри избраните":
 *   There is NO bulk push endpoint. /api/cloudcart/push/commit is explicitly
 *   single-product ("Never bulk. One PATCH per call."). So this runs N SEQUENTIAL
 *   SINGLE-PRODUCT APPROVALS — for each selected id we first POST /preview to get
 *   the live shop text (previous_seen, required by the commit route's
 *   preview-proof), then POST /commit {text, confirmed:true, dry_run:false,
 *   previous_seen}. This is not a server-side bulk operation; it is the same
 *   single approval the modal does, looped client-side, with per-id progress.
 *
 * "Отхвърли": there is no first-class "reject pending" server action. revert only
 *   undoes ALREADY-PUSHED text, which pending rows don't have. So Отхвърли here is
 *   a LOCAL skip — it just clears the selection. No server state is touched and we
 *   never imply persistence.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { Icons } from "@/components/ui/icons";
import { cn } from "@/lib/cn";

type CommitOutcome = {
  id: number;
  ok: boolean;
  dryRun: boolean;
  message?: string;
};

type PreviewResponse = {
  ai_description: string;
  ai_subheading: string | null;
  shop_description_live: string | null;
};

export type SelectionRow = {
  cloudcartId: number;
  name: string;
  /** AI text to push if /preview can't supply one (e.g. proposed_description). */
  fallbackText: string | null;
};

export function SelectionBar({
  selectedRows,
  stageTotal,
  liveEnabled,
  allOnPageSelected,
  onSelectAllStage,
  onClear,
  onApproved,
}: {
  /** The selected rows present on this page, in display order. */
  selectedRows: SelectionRow[];
  /** Real total of the active stage (the queue size), for the select-all link. */
  stageTotal: number;
  liveEnabled: boolean;
  /** True when every row currently on the page is already selected. */
  allOnPageSelected: boolean;
  /** Select every row on the page (the closest honest "select all" we can do —
   *  rows beyond this page aren't loaded, so we can't approve them blind). */
  onSelectAllStage: () => void;
  onClear: () => void;
  /** Called with the ids that were approved OK, so the table can mark them. */
  onApproved: (ids: number[]) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState<{
    done: number;
    total: number;
  } | null>(null);
  const [results, setResults] = React.useState<CommitOutcome[] | null>(null);

  const count = selectedRows.length;

  // N sequential single-product approvals — NOT a server bulk op (see file header).
  const approveSelected = React.useCallback(async () => {
    if (busy || selectedRows.length === 0) return;
    setBusy(true);
    setResults(null);
    setProgress({ done: 0, total: selectedRows.length });
    const outcomes: CommitOutcome[] = [];
    const approvedIds: number[] = [];

    for (let i = 0; i < selectedRows.length; i++) {
      const row = selectedRows[i];
      try {
        // 1) Fresh preview → live shop text (previous_seen) + AI text. The commit
        //    route refuses a live push without a matching previous_seen.
        const pre = await fetch("/api/cloudcart/push/preview", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cloudcart_id: row.cloudcartId }),
        });
        if (!pre.ok) throw new Error(`преглед HTTP ${pre.status}`);
        const preview = (await pre.json()) as PreviewResponse;
        const text = (preview.ai_description || row.fallbackText || "").trim();
        if (!text) throw new Error("няма AI описание");

        // 2) Single commit for THIS id. dry_run:false stamps the approval even in
        //    training mode (the env gate downgrades the actual PATCH to a log).
        const res = await fetch("/api/cloudcart/push/commit", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            cloudcart_id: row.cloudcartId,
            text,
            // Bulk path pushes the AI subheading as-is (no per-product edit
            // here — that's what the modal is for). Absent → left untouched.
            subheading: preview.ai_subheading ?? undefined,
            confirmed: true,
            dry_run: false,
            previous_seen: preview.shop_description_live ?? "",
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          dry_run?: boolean;
          message?: string;
          error?: string | null;
        };
        const ok = res.ok && data.ok === true;
        outcomes.push({
          id: row.cloudcartId,
          ok,
          dryRun: data.dry_run === true,
          message: ok ? undefined : data.message ?? data.error ?? `HTTP ${res.status}`,
        });
        if (ok) approvedIds.push(row.cloudcartId);
      } catch (e) {
        outcomes.push({
          id: row.cloudcartId,
          ok: false,
          dryRun: false,
          message: (e as Error).message,
        });
      }
      setProgress({ done: i + 1, total: selectedRows.length });
    }

    setResults(outcomes);
    setBusy(false);
    if (approvedIds.length > 0) {
      onApproved(approvedIds);
      router.refresh();
    }
  }, [busy, selectedRows, onApproved, router]);

  const okCount = results?.filter((r) => r.ok).length ?? 0;
  const failCount = results?.filter((r) => !r.ok).length ?? 0;

  return (
    <div
      role="region"
      aria-label="Действия върху избраните"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-[var(--color-cream)] px-4 py-3 text-[var(--color-ink)] shadow-lg sm:px-[18px]"
    >
      <span className="text-sm font-semibold tabular-nums">
        <b className="text-brass">{count.toLocaleString("bg-BG")}</b> избрани на
        тази страница
      </span>

      {!allOnPageSelected ? (
        <button
          type="button"
          onClick={onSelectAllStage}
          className="min-h-11 text-[12.5px] font-semibold text-brass underline underline-offset-2 hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass rounded"
        >
          Избери всички {stageTotal.toLocaleString("bg-BG")} за одобрение
        </button>
      ) : null}

      {progress && busy ? (
        <span
          role="status"
          aria-live="polite"
          className="text-[12.5px] tabular-nums opacity-80"
        >
          Одобрявам {progress.done.toLocaleString("bg-BG")} от{" "}
          {progress.total.toLocaleString("bg-BG")}…
        </span>
      ) : null}

      {results ? (
        <span
          role="status"
          aria-live="polite"
          className="text-[12.5px] tabular-nums"
        >
          Готово · {okCount.toLocaleString("bg-BG")} одобрени
          {failCount > 0 ? `, ${failCount.toLocaleString("bg-BG")} неуспешни` : ""}
          {!liveEnabled ? " (тренировка)" : ""}
        </span>
      ) : null}

      <span className="flex-1" />

      <button
        type="button"
        onClick={approveSelected}
        disabled={busy || count === 0}
        className={cn(
          "inline-flex min-h-11 items-center gap-2 rounded-lg bg-brass px-3.5 text-[13px] font-semibold text-white",
          "transition-opacity hover:opacity-90 disabled:opacity-50",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-cream)]",
        )}
      >
        {busy ? (
          <Icons.loader className="size-4 animate-spin" />
        ) : (
          <Icons.check className="size-4" />
        )}
        {liveEnabled ? "Одобри избраните" : "Одобри избраните (тренировка)"}
      </button>

      {/* Local skip only — no destructive "reject pending" endpoint exists. */}
      <button
        type="button"
        onClick={onClear}
        disabled={busy}
        className="inline-flex min-h-11 items-center rounded-lg border border-[var(--color-ink)]/20 bg-[var(--color-ink)]/[0.06] px-3.5 text-[13px] font-semibold disabled:opacity-50 hover:bg-[var(--color-ink)]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
      >
        Отхвърли
      </button>

      <button
        type="button"
        onClick={onClear}
        disabled={busy}
        aria-label="Отмени избора"
        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-[var(--color-ink)]/60 hover:text-[var(--color-ink)] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
      >
        <Icons.x className="size-4" />
      </button>
    </div>
  );
}
