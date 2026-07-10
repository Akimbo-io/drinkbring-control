"use client";

/**
 * Small confirm dialog for "Върни {prev} €" on a live-pushed price entry in
 * the Дневник. POSTs /api/cloudcart/price/revert with confirmed:true; the
 * route itself decides live vs training (CLOUDCART_PUSH_ENABLED), so in
 * training mode the button still works — as проба, like everything else.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { ModeBanner } from "@/components/ui/mode-badge";
import { useDialogA11y } from "@/components/ui/use-dialog-a11y";

type RevertResponse = {
  ok: boolean;
  dry_run?: boolean;
  restored_price_eur?: number;
  error?: string | null;
  message?: string | null;
  log_id?: number;
};

export type RevertTarget = {
  entryId: string;
  title: string;
  url: string | null;
  cloudcartId: number;
  variantId: number;
  /** The price the revert restores. */
  previousPriceEur: number;
  /** The price currently на витрината (what the push set). */
  pushedPriceEur: number | null;
};

const TITLE_ID = "price-revert-title";

export function RevertPriceDialog({
  target,
  liveEnabled,
  onDone,
  onClose,
}: {
  target: RevertTarget;
  liveEnabled: boolean;
  /** Called after a successful LIVE revert so the row can hide its button. */
  onDone: (entryId: string) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<RevertResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const { panelRef, panelProps } = useDialogA11y({
    onClose: () => {
      if (!busy) onClose();
    },
    titleId: TITLE_ID,
  });

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/cloudcart/price/revert", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          cloudcart_id: target.cloudcartId,
          variant_id: target.variantId,
          confirmed: true,
        }),
      });
      const data = (await res.json()) as RevertResponse;
      if (!res.ok) {
        setError(data.message ?? data.error ?? `Грешка (HTTP ${res.status})`);
        return;
      }
      setResult(data);
      if (data.ok && !data.dry_run) {
        onDone(target.entryId);
      }
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const prev = target.previousPriceEur.toFixed(2);

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/80 backdrop-blur-sm p-4"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        ref={panelRef}
        {...panelProps}
        className="relative w-full max-w-md rounded-xl border border-line-strong bg-ink-2 shadow-2xl max-h-[calc(100dvh-2rem)] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-3 border-b border-line px-5 h-14">
          <div className="flex items-center gap-2 min-w-0">
            <Icons.refresh className="size-4 text-brass shrink-0" aria-hidden />
            <div id={TITLE_ID} className="text-sm text-cream truncate">
              <span className="sr-only">Връщане на цена: </span>
              {target.title}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Затвори"
            className={cn(
              "rounded p-2.5 -m-1.5 text-cream-faint hover:text-cream transition-colors cursor-pointer",
              "disabled:opacity-40 disabled:cursor-default",
            )}
          >
            <Icons.x className="size-5" aria-hidden />
          </button>
        </header>

        <div className="space-y-4 p-5">
          <ModeBanner live={liveEnabled} />

          {result ? (
            <div
              className={cn(
                "rounded-md border p-4 text-sm",
                result.dry_run
                  ? "border-warning/30 bg-warning/5"
                  : "border-success/40 bg-success/5",
              )}
            >
              {result.dry_run ? (
                <p className="text-cream-muted">
                  <Icons.shield
                    className="inline size-3.5 mr-1.5 text-warning"
                    aria-hidden
                  />
                  Проба: нищо не е изпратено към магазина. Връщането на{" "}
                  <strong className="text-cream tabular-nums whitespace-nowrap">{prev} €</strong> е
                  записано в дневника като проба.
                </p>
              ) : (
                <p className="text-cream-muted">
                  <Icons.check
                    className="inline size-3.5 mr-1.5 text-success"
                    aria-hidden
                  />
                  Цената е върната — drinkbring.com отново продава на{" "}
                  <strong className="text-cream tabular-nums whitespace-nowrap">{prev} €</strong>.
                </p>
              )}
            </div>
          ) : (
            <>
              <p className="text-sm text-cream-muted leading-relaxed">
                Цената ще бъде върната на{" "}
                <strong className="text-cream tabular-nums whitespace-nowrap">{prev} €</strong>
                {target.pushedPriceEur != null ? (
                  <>
                    {" "}
                    (в момента{" "}
                    <span className="tabular-nums whitespace-nowrap">
                      {target.pushedPriceEur.toFixed(2)} €
                    </span>
                    )
                  </>
                ) : null}
                . Действието също се записва в дневника.
              </p>
              {target.url ? (
                <a
                  href={target.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-cream-muted hover:text-brass underline-offset-2 hover:underline"
                >
                  Виж продукта в drinkbring.com
                  <Icons.external className="size-3 opacity-70" aria-hidden />
                </a>
              ) : null}
            </>
          )}

          {error ? (
            <div
              role="alert"
              className="rounded-md border border-danger/40 bg-danger/5 p-3 text-xs text-cream-muted"
            >
              <Icons.x className="inline size-3.5 mr-1.5 text-danger" aria-hidden />
              {error}
            </div>
          ) : null}
        </div>

        <footer className="border-t border-line px-5 py-3 flex items-center justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
            {result ? "Затвори" : "Откажи"}
          </Button>
          {!result ? (
            <Button size="sm" onClick={confirm} disabled={busy}>
              {busy ? (
                <Icons.loader className="animate-spin" />
              ) : (
                <Icons.refresh />
              )}
              {liveEnabled ? `Върни ${prev} €` : `Върни ${prev} € (тренировка)`}
            </Button>
          ) : null}
        </footer>
      </div>
    </div>
  );
}
