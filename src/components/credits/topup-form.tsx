"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Icons } from "@/components/ui/icons";
import { eurToCredits, creditsToEur } from "@/lib/credits/pricing";

const QUICK_EUR = [10, 25, 50, 100];

/**
 * Owner-only manual refill. Enter an amount in EUR, see the credits it buys,
 * post to /api/credits/topup, then refresh so the balance + ledger update.
 * StrictMode-safe via inFlightRef.
 */
export function TopUpForm() {
  const router = useRouter();
  const [eur, setEur] = React.useState<string>("");
  const [note, setNote] = React.useState<string>("");
  const [busy, setBusy] = React.useState(false);
  const inFlightRef = React.useRef(false);

  const eurNum = Number(eur);
  const credits = Number.isFinite(eurNum) && eurNum > 0 ? eurToCredits(eurNum) : 0;

  const submit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (inFlightRef.current) return;
      if (!(credits > 0)) {
        toast.error("Въведи сума в евро по-голяма от нула.");
        return;
      }
      inFlightRef.current = true;
      setBusy(true);
      try {
        const res = await fetch("/api/credits/topup", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ credits, note: note.trim() || null }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          balance?: number;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || "Зареждането не успя. Опитай отново.");
        }
        toast.success(
          `Заредени ${credits.toLocaleString("bg-BG")} кредита. Нов баланс: ${(data.balance ?? 0).toLocaleString("bg-BG")}.`,
        );
        setEur("");
        setNote("");
        router.refresh();
      } catch (err) {
        const m = (err as Error).message;
        toast.error(/[а-яА-Я]/.test(m) ? m : "Зареждането не успя. Опитай отново.");
      } finally {
        inFlightRef.current = false;
        setBusy(false);
      }
    },
    [credits, note, router],
  );

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {QUICK_EUR.map((amount) => (
          <button
            key={amount}
            type="button"
            onClick={() => setEur(String(amount))}
            className="rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-medium text-cream-muted transition-colors hover:border-brass/50 hover:text-cream"
          >
            €{amount}
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="block flex-1">
          <span className="mb-1.5 block text-xs text-cream-faint">Сума (EUR)</span>
          <Input
            type="number"
            min="1"
            step="1"
            inputMode="decimal"
            placeholder="напр. 50"
            value={eur}
            onChange={(e) => setEur(e.target.value)}
          />
        </label>
        <label className="block flex-1">
          <span className="mb-1.5 block text-xs text-cream-faint">
            Бележка (по избор)
          </span>
          <Input
            type="text"
            placeholder="напр. месечно зареждане"
            value={note}
            maxLength={200}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <Button type="submit" disabled={busy || !(credits > 0)} className="shrink-0">
          {busy ? (
            <>
              <Icons.loader className="animate-spin" /> Зарежда…
            </>
          ) : (
            <>
              <Icons.coins /> Зареди
            </>
          )}
        </Button>
      </div>

      <p className="text-xs text-cream-faint">
        {credits > 0 ? (
          <>
            = <span className="font-medium text-brass tabular-nums">{credits.toLocaleString("bg-BG")}</span> кредита
            {" "}
            (1 кредит = €0.01, тоест 100 кредита = €1).
          </>
        ) : (
          <>1 кредит = €0.01. 100 кредита = €1.</>
        )}
      </p>
    </form>
  );
}
