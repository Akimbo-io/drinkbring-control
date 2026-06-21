"use client";

import * as React from "react";
import Link from "next/link";
import { Icons } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { creditsToEur } from "@/lib/credits/pricing";

/**
 * Live balance pill for the sidebar footer. Polls /api/credits (cheap) every
 * 30s and on window focus so it stays current after a spend without a full
 * page reload. Hides itself when credits aren't configured (balance null).
 */
export function CreditsBadge({ lowThreshold = 200 }: { lowThreshold?: number }) {
  const [balance, setBalance] = React.useState<number | null>(null);
  const [loaded, setLoaded] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      const res = await fetch("/api/credits", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { balance: number | null };
      setBalance(data.balance);
    } catch {
      // network blip — keep the last value
    } finally {
      setLoaded(true);
    }
  }, []);

  React.useEffect(() => {
    load();
    const id = setInterval(load, 30_000);
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  // Pre-migration / not configured → don't show a broken pill.
  if (loaded && balance == null) return null;

  const low = balance != null && balance < lowThreshold;

  return (
    <Link
      href="/credits"
      className={cn(
        "flex items-center justify-between rounded-md border px-3 py-2 text-xs transition-colors",
        low
          ? "border-warning/40 bg-warning/5 text-warning hover:border-warning/60"
          : "border-line bg-surface/60 text-cream-muted hover:border-brass/40 hover:text-cream",
      )}
      aria-label="Кредити"
    >
      <span className="flex items-center gap-2">
        <Icons.coins className={cn("size-3.5", low ? "text-warning" : "text-brass")} />
        <span className="font-medium">Кредити</span>
      </span>
      <span className="tabular-nums">
        {balance == null ? (
          "…"
        ) : (
          <>
            {balance.toLocaleString("bg-BG")}
            <span className="ml-1 text-cream-faint">≈ €{creditsToEur(balance).toFixed(2)}</span>
          </>
        )}
      </span>
    </Link>
  );
}
