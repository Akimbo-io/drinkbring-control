"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { useDialogA11y } from "@/components/ui/use-dialog-a11y";
import { costOfUsd, creditsToEur, RAW_USD } from "@/lib/credits/pricing";

/**
 * "Обработи всички" — client-driven loop over the existing batch endpoint.
 *
 * Vercel Hobby caps a function at 300s, so one long server run is impossible.
 * Instead the BROWSER repeatedly POSTs /api/catalog/enrich (batch of 10) until
 * the pending queue is empty, the operator presses Стоп, or 3 consecutive
 * batches fail. Never auto-starts: an explicit confirm dialog guards the spend.
 */

const TITLE_ID = "enrich-all-confirm-title";
const MAX_CONSECUTIVE_FAILED_BATCHES = 3;
/** How many recent batch durations feed the rolling ETA average. */
const ROLLING_WINDOW = 5;

type RunResult =
  | { kind: "done"; ok: number; failed: number }
  | { kind: "stopped"; ok: number; failed: number; remaining: number }
  | { kind: "halted"; ok: number; failed: number }
  | { kind: "no_credits"; ok: number; failed: number };

function formatEta(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "под минута";
  if (minutes < 60) return `~${minutes} мин`;
  const hours = ms / 3_600_000;
  const rounded = hours < 10 ? Math.round(hours * 10) / 10 : Math.round(hours);
  return `~${rounded.toLocaleString("bg-BG")} ч`;
}

export function EnrichAllButton({
  pendingCount,
  batchSize = 10,
}: {
  /** Products still without AI description (server-rendered at page load). */
  pendingCount: number;
  batchSize?: number;
}) {
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [running, setRunning] = React.useState(false);
  const [stopRequested, setStopRequested] = React.useState(false);
  const [processed, setProcessed] = React.useState(0);
  const [target, setTarget] = React.useState(0);
  const [etaMs, setEtaMs] = React.useState<number | null>(null);
  const [result, setResult] = React.useState<RunResult | null>(null);
  const stopRef = React.useRef(false);
  const inFlightRef = React.useRef(false);

  const runAll = React.useCallback(async () => {
    if (inFlightRef.current || pendingCount === 0) return;
    inFlightRef.current = true;
    setConfirmOpen(false);
    setRunning(true);
    setResult(null);
    setEtaMs(null);
    stopRef.current = false;
    setStopRequested(false);
    const total = pendingCount;
    setTarget(total);
    setProcessed(0);

    let done = 0;
    let okTotal = 0;
    let failedTotal = 0;
    let consecutiveFailed = 0;
    const durations: number[] = [];

    try {
      for (;;) {
        const batchStartedAt = Date.now();
        let batchOk = 0;
        let batchFailed = 0;
        let queueEmpty = false;
        let batchErrored = false;

        try {
          const res = await fetch("/api/catalog/enrich", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ limit: batchSize }),
          });
          // Out of credits: stop cleanly with a clear message, not a generic fail.
          if (res.status === 402) {
            setResult({ kind: "no_credits", ok: okTotal, failed: failedTotal });
            break;
          }
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buf = "";
          for (;;) {
            const { value, done: streamDone } = await reader.read();
            if (streamDone) break;
            buf += decoder.decode(value, { stream: true });
            let idx: number;
            while ((idx = buf.indexOf("\n")) >= 0) {
              const line = buf.slice(0, idx).trim();
              buf = buf.slice(idx + 1);
              if (!line) continue;
              try {
                const ev = JSON.parse(line) as Record<string, unknown>;
                if (ev.event === "start" && (ev.total as number) === 0) {
                  // Server found nothing left to enrich — the queue is drained.
                  queueEmpty = true;
                } else if (ev.event === "progress") {
                  if (ev.ok === true) batchOk += 1;
                  else batchFailed += 1;
                  setProcessed(Math.min(total, done + batchOk + batchFailed));
                }
              } catch {
                // skip non-JSON lines
              }
            }
          }
        } catch {
          batchErrored = true;
        }

        if (queueEmpty) {
          setResult({ kind: "done", ok: okTotal, failed: failedTotal });
          break;
        }

        done += batchOk + batchFailed;
        okTotal += batchOk;
        failedTotal += batchFailed;
        setProcessed(Math.min(total, done));

        // A batch "succeeded" only if at least one product was actually saved —
        // otherwise the same rows get re-picked forever and we'd loop (and pay)
        // endlessly. Three such batches in a row → halt.
        const batchSucceeded = !batchErrored && batchOk > 0;
        consecutiveFailed = batchSucceeded ? 0 : consecutiveFailed + 1;
        if (consecutiveFailed >= MAX_CONSECUTIVE_FAILED_BATCHES) {
          setResult({ kind: "halted", ok: okTotal, failed: failedTotal });
          break;
        }

        if (batchSucceeded) {
          durations.push(Date.now() - batchStartedAt);
          if (durations.length > ROLLING_WINDOW) durations.shift();
          const avgBatch =
            durations.reduce((a, b) => a + b, 0) / durations.length;
          const perItem = avgBatch / Math.max(1, batchOk + batchFailed);
          setEtaMs(Math.max(0, total - done) * perItem);
        }

        if (done >= total) {
          setResult({ kind: "done", ok: okTotal, failed: failedTotal });
          break;
        }
        // Стоп finishes the batch that was already in flight, then halts here.
        if (stopRef.current) {
          setResult({
            kind: "stopped",
            ok: okTotal,
            failed: failedTotal,
            remaining: Math.max(0, total - done),
          });
          break;
        }
      }
    } finally {
      inFlightRef.current = false;
      setRunning(false);
      setEtaMs(null);
      router.refresh();
    }
  }, [batchSize, pendingCount, router]);

  return (
    <>
      <div className="flex items-center gap-2">
        {running ? (
          <span
            role="status"
            aria-live="polite"
            className="text-[11px] text-cream-faint mono-num whitespace-nowrap"
          >
            {processed.toLocaleString("bg-BG")} от{" "}
            {target.toLocaleString("bg-BG")}
            {etaMs != null ? ` · ${formatEta(etaMs)} оставащи` : ""}
            {stopRequested ? " · спира след тази стъпка…" : ""}
          </span>
        ) : null}
        {!running && result ? (
          result.kind === "halted" ? (
            <span role="alert" className="text-[11px] text-danger">
              Спряхме след 3 поредни неуспешни стъпки. Готови:{" "}
              {result.ok.toLocaleString("bg-BG")}. Опитай отново по-късно.
            </span>
          ) : result.kind === "no_credits" ? (
            <span role="alert" className="text-[11px] text-warning">
              Недостатъчно кредити. Готови: {result.ok.toLocaleString("bg-BG")}.
              Зареди от „Кредити“ и продължи.
            </span>
          ) : (
            <span role="status" className="text-[11px] text-cream-faint">
              {result.kind === "stopped"
                ? `Спряно. Готови: ${result.ok.toLocaleString("bg-BG")}, остават ${result.remaining.toLocaleString("bg-BG")}.`
                : `Готово! Обработени: ${result.ok.toLocaleString("bg-BG")}${
                    result.failed > 0
                      ? `, неуспешни: ${result.failed.toLocaleString("bg-BG")}`
                      : ""
                  }.`}
            </span>
          )
        ) : null}
        {running ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              stopRef.current = true;
              setStopRequested(true);
            }}
            disabled={stopRequested}
          >
            <Icons.pause /> Стоп
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setConfirmOpen(true)}
            disabled={pendingCount === 0}
          >
            <Icons.zap /> Обработи всички ({pendingCount.toLocaleString("bg-BG")})
          </Button>
        )}
      </div>

      {confirmOpen ? (
        <ConfirmDialog
          count={pendingCount}
          estimateCredits={costOfUsd(pendingCount * RAW_USD["product.description"]).credits}
          onConfirm={runAll}
          onClose={() => setConfirmOpen(false)}
        />
      ) : null}
    </>
  );
}

function ConfirmDialog({
  count,
  estimateCredits,
  onConfirm,
  onClose,
}: {
  count: number;
  estimateCredits: number;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { panelRef, panelProps } = useDialogA11y({ onClose, titleId: TITLE_ID });
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        {...panelProps}
        tabIndex={-1}
        className="w-full max-w-md rounded-xl border border-line-strong bg-ink-2 shadow-2xl p-5 outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <Icons.sparkles className="size-5 text-brass shrink-0 mt-0.5" />
          <div className="min-w-0 space-y-2">
            <h2 id={TITLE_ID} className="text-sm font-medium text-cream">
              Обработка на целия каталог
            </h2>
            <p className="text-xs text-cream-muted leading-relaxed">
              Ще обработим {count.toLocaleString("bg-BG")} продукта с AI. Можеш да
              спреш по всяко време. Продължи?
            </p>
            <p className="rounded-md border border-brass/20 bg-brass/5 px-2.5 py-1.5 text-[11px] text-cream-muted">
              Очаквана цена:{" "}
              <span className="font-medium text-brass tabular-nums">
                ~{estimateCredits.toLocaleString("bg-BG")} кредита
              </span>{" "}
              (≈ €{creditsToEur(estimateCredits).toFixed(2)}). Таксува се само за
              успешно обработените.
            </p>
            <p className="text-[11px] text-cream-faint">
              Страницата трябва да остане отворена, докато тече обработката.
            </p>
          </div>
        </div>
        <div className="mt-4 flex items-center justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Откажи
          </Button>
          <Button size="sm" onClick={onConfirm}>
            <Icons.zap /> Да, започни
          </Button>
        </div>
      </div>
    </div>
  );
}
