"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { ModeBanner } from "@/components/ui/mode-badge";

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

export function PriceModal({
  cloudcartId,
  name,
  suggestedEur,
  lowestEur,
  lowestShopName,
  liveEnabled,
  onClose,
}: {
  cloudcartId: number;
  name: string;
  suggestedEur: number;
  lowestEur: number;
  lowestShopName: string;
  liveEnabled: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [phase, setPhase] = React.useState<Phase>("loading");
  const [preview, setPreview] = React.useState<PreviewResponse | null>(null);
  const [priceInput, setPriceInput] = React.useState<string>(
    suggestedEur.toFixed(2),
  );
  const [commitResult, setCommitResult] = React.useState<CommitResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  // No sync setState at the top: phase already starts as "loading" and the
  // mount effect is the first caller (react-hooks/set-state-in-effect).
  // Event-handler re-callers flip the phase themselves.
  const loadPreview = React.useCallback(async () => {
    try {
      const res = await fetch("/api/cloudcart/price/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cloudcart_id: cloudcartId }),
      });
      const data = (await res.json()) as PreviewResponse;
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setPreview(data);
      setPhase("ready");
    } catch (e) {
      setError((e as Error).message);
      setPhase("error");
    }
  }, [cloudcartId]);

  React.useEffect(() => {
    // False positive: every setState inside loadPreview happens after the
    // first `await` (i.e. asynchronously) — nothing fires during the effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadPreview();
  }, [loadPreview]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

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
          cloudcart_id: cloudcartId,
          variant_id: Number(preview.variant_id),
          new_price_eur: parsedPrice,
          lowest_competitor_eur: lowestEur,
          confirmed: true,
          dry_run: dryRun,
          // Preview-proof: prove we approved against the price the shop shows now.
          previous_seen_eur: livePrice,
        }),
      });
      const data = (await res.json()) as CommitResponse;
      setCommitResult(data);
      if (data.ok && !data.dry_run) {
        setPhase("committed");
        router.refresh();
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

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-2xl max-h-[90vh] flex flex-col rounded-xl border border-line-strong bg-ink-2 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-line px-5 h-14 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <Icons.trendDown className="size-4 text-brass shrink-0" />
            <div className="min-w-0">
              <div className="text-sm text-cream truncate">{name}</div>
              <div className="text-[11px] text-cream-faint mono-num">
                CloudCart #{cloudcartId}
                {preview?.sku ? ` · SKU ${preview.sku}` : ""}
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Затвори"
            className="text-cream-faint hover:text-cream transition-colors cursor-pointer"
          >
            <Icons.x className="size-5" />
          </button>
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
                <strong className="text-cream">{parsedPrice.toFixed(2)} €</strong>.
                {preview?.url ? (
                  <>
                    {" "}Виж{" "}
                    <a
                      href={preview.url}
                      target="_blank"
                      className="underline hover:text-brass"
                      rel="noreferrer"
                    >
                      страницата на продукта
                    </a>
                    .
                  </>
                ) : null}
              </div>
            </div>
          ) : preview ? (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-3">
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
                  value={lowestEur}
                  hint={lowestShopName}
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
          <footer className="border-t border-line px-5 py-3 flex items-center justify-end gap-2 shrink-0">
            <Button variant="ghost" size="sm" onClick={onClose}>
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
                  {liveEnabled ? "Одобри и приложи" : "Одобри (симулация)"}
                </Button>
              </>
            ) : null}
          </footer>
        ) : null}
      </div>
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
        <div className="text-xl tabular-nums text-cream">
          {value != null ? `${value.toFixed(2)} €` : "—"}
        </div>
        <div className="text-[10px] text-cream-faint mt-1 truncate">
          {hint ?? " "}
        </div>
      </div>
    </div>
  );
}
