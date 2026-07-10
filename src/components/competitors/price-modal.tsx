"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { ModeBanner } from "@/components/ui/mode-badge";
import { useDialogA11y } from "@/components/ui/use-dialog-a11y";
import { eur } from "@/lib/format";
import { DismissDialog } from "./dismiss-dialog";

type PreviewResponse = {
  cloudcart_id: number;
  variant_id: string | null;
  name: string;
  url: string | null;
  sku: string | null;
  our_db_price_eur: number | null;
  live_price_eur: number | null;
  live_quantity: number | null;
  live_error: string | null;
  error?: string;
};

type CommitResponse = {
  ok: boolean;
  dry_run: boolean;
  reason?: string;
  previous_price_eur?: number | null;
  pushed_price_eur?: number;
  http_status?: number;
  error?: string | null;
  message?: string;
  log_id?: number;
};

type Phase = "loading" | "ready" | "committed" | "error";

/** The slice of a suggestion row the approval dialog needs. */
export type PriceModalItem = {
  productId: number;
  cloudcartId: number;
  productName: string;
  productUrl: string | null;
  lowestPrice: number;
  lowestShopId: string;
  lowestShopName: string;
  lowestShopUrl: string | null;
  suggestedEur: number;
};

/**
 * Approval dialog over the suggestion queue. The parent passes the queue in
 * the order the operator saw it plus the current index; ←/→ (buttons and
 * arrow keys) move through it, and a successful live approval auto-advances
 * to the next row not yet approved this session. The parent remounts this
 * component per row (key per product), so the preview-proof flow — load the
 * LIVE price for this cloudcartId before anything can be committed — re-runs
 * on every navigation.
 */
export function PriceModal({
  rows,
  index,
  approvedIds,
  dismissedKeys,
  liveEnabled,
  onNavigate,
  onApproved,
  onDismissed,
  onClose,
}: {
  /** The visible queue, frozen at the moment the dialog was opened. */
  rows: PriceModalItem[];
  index: number;
  /** productIds approved this session — auto-advance skips them. */
  approvedIds: number[];
  /** "productId:shopId" pairs dismissed this session — auto-advance skips them too. */
  dismissedKeys: string[];
  liveEnabled: boolean;
  onNavigate: (index: number) => void;
  /** committedPriceEur = the price actually pushed (the operator may have edited it). */
  onApproved: (productId: number, committedPriceEur?: number) => void;
  /** Called after the dismiss API confirmed hiding the row's pair. */
  onDismissed: (item: PriceModalItem) => void;
  onClose: () => void;
}) {
  const row = rows[index];
  const router = useRouter();
  const [phase, setPhase] = React.useState<Phase>("loading");
  const [preview, setPreview] = React.useState<PreviewResponse | null>(null);
  const [priceInput, setPriceInput] = React.useState<string>(
    row.suggestedEur.toFixed(2),
  );
  const [commitResult, setCommitResult] = React.useState<CommitResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  // "Отхвърли" opens a nested dialog; while it's open this modal's a11y layer
  // (focus trap, Escape, scroll lock) is suspended so the layers don't fight.
  const [dismissOpen, setDismissOpen] = React.useState(false);

  // Focus trap, Escape-to-close, aria props, focus restore, scroll lock.
  // While a write is in flight the dialog must not be dismissible — the
  // guarded onClose makes Escape / backdrop / Затвори no-ops until it lands.
  const titleId = "price-modal-title";
  const { panelRef, panelProps } = useDialogA11y({
    onClose: () => {
      if (!busy) onClose();
    },
    titleId,
    enabled: !dismissOpen,
  });

  // No sync setState at the top: phase already starts as "loading" and the
  // mount effect is the first caller (react-hooks/set-state-in-effect).
  // Event-handler re-callers flip the phase themselves.
  const loadPreview = React.useCallback(async () => {
    try {
      const res = await fetch("/api/cloudcart/price/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cloudcart_id: row.cloudcartId }),
      });
      const data = (await res.json()) as PreviewResponse;
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setPreview(data);
      setPhase("ready");
    } catch (e) {
      setError((e as Error).message);
      setPhase("error");
    }
  }, [row.cloudcartId]);

  React.useEffect(() => {
    // False positive: every setState inside loadPreview happens after the
    // first `await` (i.e. asynchronously) — nothing fires during the effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadPreview();
  }, [loadPreview]);

  // ←/→ walk the queue (skipped while typing in a field or mid-commit).
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const t = e.target;
      if (
        t instanceof HTMLElement &&
        (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)
      ) {
        return;
      }
      if (busy || dismissOpen) return;
      if (e.key === "ArrowLeft" && index > 0) {
        e.preventDefault();
        onNavigate(index - 1);
      } else if (e.key === "ArrowRight" && index < rows.length - 1) {
        e.preventDefault();
        onNavigate(index + 1);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, dismissOpen, index, rows.length, onNavigate]);

  // Next row in the queue that hasn't been approved or dismissed this session.
  const nextPendingIndex = React.useMemo(() => {
    for (let i = index + 1; i < rows.length; i++) {
      const r = rows[i];
      if (approvedIds.includes(r.productId)) continue;
      if (dismissedKeys.includes(`${r.productId}:${r.lowestShopId}`)) continue;
      return i;
    }
    return null;
  }, [rows, index, approvedIds, dismissedKeys]);

  const parsedPrice = Number(priceInput.replace(",", "."));
  const priceValid = Number.isFinite(parsedPrice) && parsedPrice > 0;
  const livePrice = preview?.live_price_eur ?? null;
  const changePct =
    priceValid && livePrice != null && livePrice > 0
      ? ((parsedPrice - livePrice) / livePrice) * 100
      : null;

  const callCommit = async (dryRun: boolean) => {
    if (busy || !priceValid || !preview?.variant_id) return;
    setBusy(true);
    setCommitResult(null);
    try {
      const res = await fetch("/api/cloudcart/price/commit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          cloudcart_id: row.cloudcartId,
          variant_id: Number(preview.variant_id),
          new_price_eur: parsedPrice,
          lowest_competitor_eur: row.lowestPrice,
          confirmed: true,
          dry_run: dryRun,
          // Preview-proof: prove we approved against the price the shop shows now.
          previous_seen_eur: livePrice,
        }),
      });
      const data = (await res.json()) as CommitResponse;
      setCommitResult(data);
      if (data.ok && !data.dry_run) {
        // Pass the price that was actually committed (the response echoes it;
        // fall back to the parsed input) so the row's applied note is exact.
        onApproved(row.productId, data.pushed_price_eur ?? parsedPrice);
        router.refresh();
        if (nextPendingIndex != null) {
          // Conveyor: straight to the next pending row (fresh preview there).
          onNavigate(nextPendingIndex);
        } else {
          setPhase("committed");
        }
      } else if (res.status === 409 || res.status === 428) {
        // Shop repriced since the preview — show the operator the real state.
        setPhase("loading");
        await loadPreview();
      }
    } catch (e) {
      setError((e as Error).message);
      setPhase("error");
    } finally {
      setBusy(false);
    }
  };

  const navButtonClass = cn(
    "grid size-10 shrink-0 place-items-center sm:size-auto rounded p-1 text-cream-faint hover:text-cream transition-colors cursor-pointer",
    "disabled:opacity-40 disabled:cursor-default disabled:hover:text-cream-faint",
  );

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
        className="relative w-full max-w-2xl max-h-[90vh] flex flex-col rounded-xl border border-line-strong bg-ink-2 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-3 border-b border-line px-5 h-14 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <Icons.trendDown className="size-4 text-brass shrink-0" />
            <div className="min-w-0">
              <div id={titleId} className="text-sm text-cream truncate">
                <span className="sr-only">Корекция на цена: </span>
                {row.productName}
              </div>
              <div className="text-[11px] text-cream-faint mono-num">
                CloudCart #{row.cloudcartId}
                {preview?.sku ? ` · SKU ${preview.sku}` : ""}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <span className="text-[11px] text-cream-faint tabular-nums whitespace-nowrap mr-1">
              {index + 1} от {rows.length}
            </span>
            <button
              type="button"
              onClick={() => onNavigate(index - 1)}
              disabled={busy || index === 0}
              aria-label="Предишно предложение"
              title="Предишно (←)"
              className={navButtonClass}
            >
              <Icons.chevronLeft className="size-4" aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => onNavigate(index + 1)}
              disabled={busy || index >= rows.length - 1}
              aria-label="Следващо предложение"
              title="Следващо (→)"
              className={navButtonClass}
            >
              <Icons.chevronRight className="size-4" aria-hidden />
            </button>
            <span className="w-px h-4 bg-line mx-1" aria-hidden />
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              aria-label="Затвори"
              className={navButtonClass}
            >
              <Icons.x className="size-5" aria-hidden />
            </button>
          </div>
        </header>

        <div className="border-b border-line px-5 py-3">
          <ModeBanner live={liveEnabled} />
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {phase === "loading" ? (
            <div className="grid place-items-center h-40 text-cream-faint">
              <div className="flex items-center gap-2 text-sm">
                <Icons.loader className="animate-spin size-4" />
                Зарежда живата цена от drinkbring.com…
              </div>
            </div>
          ) : phase === "error" ? (
            <div className="rounded-md border border-danger/40 bg-danger/5 p-4 text-sm">
              <div className="text-danger font-medium mb-1">Грешка</div>
              <div className="text-cream-muted text-xs">{error}</div>
            </div>
          ) : phase === "committed" ? (
            <div className="rounded-md border border-success/40 bg-success/5 p-5 text-center space-y-3">
              <Icons.check className="mx-auto size-10 text-success" />
              <div className="text-cream font-medium">Цената е приложена</div>
              <div className="text-cream-muted text-xs">
                drinkbring.com сега продава на{" "}
                <strong className="text-cream whitespace-nowrap">
                  {eur(parsedPrice)}
                </strong>
                .
                {preview?.url ? (
                  <>
                    {" "}Виж{" "}
                    <a
                      href={preview.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Отвори ${row.productName} в drinkbring.com`}
                      className="underline hover:text-brass inline-flex items-center gap-1"
                    >
                      страницата на продукта
                      <Icons.external className="size-3" aria-hidden />
                    </a>
                    .
                  </>
                ) : null}
              </div>
            </div>
          ) : preview ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <PriceBox
                  label="Живо в магазина"
                  badge={<Badge tone="neutral">сега</Badge>}
                  value={livePrice}
                  hint={
                    preview.live_quantity != null
                      ? `наличност ${preview.live_quantity}`
                      : undefined
                  }
                />
                <PriceBox
                  label="Най-ниска на пазара"
                  badge={<Badge tone="oxblood">конкурент</Badge>}
                  value={row.lowestPrice}
                  hint={row.lowestShopName}
                />
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] uppercase tracking-wider text-cream-faint">
                      Нова цена
                    </span>
                    <Badge tone="brass">предложена</Badge>
                  </div>
                  <div className="rounded-md border border-brass/40 bg-surface/40 p-3">
                    <div className="flex items-baseline gap-1">
                      <input
                        value={priceInput}
                        onChange={(e) => setPriceInput(e.target.value)}
                        inputMode="decimal"
                        className={cn(
                          "w-full bg-transparent text-xl tabular-nums text-cream",
                          "focus:outline-none border-b border-transparent focus:border-brass",
                          !priceValid && "text-danger",
                        )}
                        aria-label="Нова цена в евро"
                      />
                      <span className="text-xs text-cream-faint shrink-0">€</span>
                    </div>
                    <div className="text-[10px] text-cream-faint mt-1 tabular-nums">
                      {changePct != null
                        ? `${changePct > 0 ? "+" : ""}${changePct.toFixed(1)}% спрямо живата`
                        : "—"}
                    </div>
                  </div>
                </div>
              </div>

              {row.productUrl || row.lowestShopUrl ? (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                  <span className="text-cream-faint">Провери преди одобрение:</span>
                  {row.productUrl ? (
                    <a
                      href={row.productUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Отвори ${row.productName} в drinkbring.com`}
                      className="inline-flex items-center gap-1 text-cream-muted hover:text-brass underline-offset-2 hover:underline"
                    >
                      нашата страница
                      <Icons.external className="size-3 opacity-70 shrink-0" aria-hidden />
                    </a>
                  ) : null}
                  {row.lowestShopUrl ? (
                    <a
                      href={row.lowestShopUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Отвори офертата в ${row.lowestShopName}`}
                      className="inline-flex items-center gap-1 text-cream-muted hover:text-brass underline-offset-2 hover:underline"
                    >
                      офертата в {row.lowestShopName}
                      <Icons.external className="size-3 opacity-70 shrink-0" aria-hidden />
                    </a>
                  ) : null}
                </div>
              ) : null}

              {preview.live_error ? (
                <div className="rounded-md border border-warning/30 bg-warning/5 p-3 text-xs text-cream-muted">
                  <Icons.flag className="inline size-3.5 mr-1.5 text-warning" />
                  Живата цена не можа да се зареди: {preview.live_error}
                </div>
              ) : null}

              <p className="text-xs text-cream-faint">
                Прилага се само тази цена, само за този продукт. Записва се в
                дневника с предишната стойност, за да може да бъде
                възстановена.
              </p>
            </div>
          ) : null}

          {commitResult ? (
            <div
              className={cn(
                "mt-4 rounded-md border p-3 text-xs",
                commitResult.ok
                  ? "border-success/30 bg-success/5 text-cream-muted"
                  : "border-danger/30 bg-danger/5 text-cream-muted",
              )}
            >
              {commitResult.dry_run ? (
                <>
                  <Icons.shield className="inline size-3.5 mr-1.5 text-brass" />
                  Тест: нищо не е изпратено към магазина.
                  {commitResult.log_id ? (
                    <> Записано в дневника (№{commitResult.log_id}).</>
                  ) : null}
                </>
              ) : commitResult.ok ? (
                <>
                  <Icons.check className="inline size-3.5 mr-1.5 text-success" />
                  Приложено успешно.
                  {commitResult.log_id ? (
                    <> Записано в дневника (№{commitResult.log_id}).</>
                  ) : null}
                </>
              ) : (
                <>
                  <Icons.x className="inline size-3.5 mr-1.5 text-danger" />
                  {commitResult.message ?? commitResult.error}
                </>
              )}
            </div>
          ) : null}
        </div>

        {phase === "ready" || phase === "committed" ? (
          <footer className="border-t border-line px-5 py-3 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div>
              {phase === "ready" ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setDismissOpen(true)}
                  disabled={busy}
                  aria-label={`Отхвърли предложението за ${row.productName}`}
                >
                  <Icons.eyeOff /> Отхвърли
                </Button>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
                {phase === "committed" ? "Затвори" : "Откажи"}
              </Button>
              {phase === "ready" ? (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => callCommit(true)}
                    disabled={busy || !priceValid || !preview?.variant_id}
                  >
                    {busy ? <Icons.loader className="animate-spin" /> : <Icons.shield />}
                    Симулирай
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => callCommit(false)}
                    disabled={busy || !priceValid || !preview?.variant_id}
                  >
                    {busy ? <Icons.loader className="animate-spin" /> : <Icons.send />}
                    {liveEnabled
                      ? nextPendingIndex != null
                        ? "Одобри и следващ"
                        : "Одобри и приложи"
                      : "Одобри (тренировка)"}
                  </Button>
                </>
              ) : null}
            </div>
          </footer>
        ) : null}
      </div>

      {dismissOpen ? (
        <DismissDialog
          target={{
            productId: row.productId,
            shopId: row.lowestShopId,
            productName: row.productName,
            shopName: row.lowestShopName,
          }}
          onClose={() => setDismissOpen(false)}
          onDismissed={() => {
            setDismissOpen(false);
            onDismissed(row);
            // Conveyor: same rhythm as approve — straight to the next pending
            // row, or close when this was the last one.
            if (nextPendingIndex != null) {
              onNavigate(nextPendingIndex);
            } else {
              onClose();
            }
          }}
        />
      ) : null}
    </div>
  );
}

function PriceBox({
  label,
  badge,
  value,
  hint,
}: {
  label: string;
  badge: React.ReactNode;
  value: number | null;
  hint?: string;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] uppercase tracking-wider text-cream-faint">
          {label}
        </span>
        {badge}
      </div>
      <div className="rounded-md border border-line bg-surface/40 p-3">
        <div className="text-xl tabular-nums text-cream whitespace-nowrap">
          {eur(value)}
        </div>
        <div className="text-[10px] text-cream-faint mt-1 truncate">
          {hint ?? " "}
        </div>
      </div>
    </div>
  );
}
