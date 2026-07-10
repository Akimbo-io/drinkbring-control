"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { cn } from "@/lib/cn";

/**
 * The Режим chip. For owners it IS the switch: one click flips test↔live via
 * POST /api/settings/live-mode (the route stays owner-only, and every real
 * write downstream still has its own per-action confirm). Workers keep the
 * read-only chip that deep-links to the mode card in Настройки.
 */
export function ModeChip({ liveMode, canToggle }: { liveMode: boolean; canToggle: boolean }) {
  const router = useRouter();
  // Optimistic value while a flip is in flight; null = follow the server prop.
  const [override, setOverride] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);
  // Once the server catches up (router.refresh() re-rendered the layout with
  // the flipped value), drop the override and follow the prop again — the
  // React-sanctioned "adjust state during render" pattern, no effect needed.
  if (override !== null && override === liveMode) setOverride(null);
  const live = override ?? liveMode;

  async function flip() {
    if (busy) return;
    const next = !live;
    setBusy(true);
    setOverride(next); // optimistic — cleared on failure
    try {
      const res = await fetch("/api/settings/live-mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setOverride(data.enabled === true);
      toast.success(data.enabled ? "Таблото е НА ЖИВО" : "Таблото е в тренировъчен режим", {
        description: data.enabled
          ? "Одобрените промени вече отиват в магазина drinkbring.com."
          : "Одобренията само се симулират — магазинът не се променя.",
      });
      router.refresh();
    } catch (err) {
      setOverride(null); // back to server truth
      toast.error("Превключването не успя", { description: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const body = (
    <>
      <div className="mb-2 flex items-center justify-between">
        <span className="font-mono text-[9px] font-semibold uppercase tracking-[0.2em] text-cream-faint">
          Режим
        </span>
        <span
          aria-hidden
          className={cn(
            "relative h-[18px] w-8 rounded-full transition-colors",
            live ? "bg-success" : "bg-line-strong",
            busy && "opacity-60",
          )}
        >
          <span
            className={cn(
              "absolute top-0.5 size-3.5 rounded-full bg-white shadow transition-all",
              live ? "left-[18px]" : "left-0.5",
            )}
          />
        </span>
      </div>
      <div
        className={cn(
          "flex items-center gap-2 text-[13px] font-semibold",
          live ? "text-success" : "text-brass",
        )}
      >
        <span className="size-[7px] rounded-full bg-current" />
        {live ? "На живо" : "Тренировка"}
      </div>
      <div className="mt-1.5 text-left text-[10px] text-cream-faint transition-colors group-hover/mode:text-cream-muted">
        {canToggle
          ? live
            ? "Натисни за тренировка"
            : "Натисни за НА ЖИВО"
          : "Смяна от Настройки →"}
      </div>
    </>
  );

  const frame = cn(
    "group/mode block w-full rounded-lg border bg-ink/60 p-3 transition-colors",
    live ? "border-success/40 hover:border-success/60" : "border-line hover:border-line-strong",
  );

  if (!canToggle) {
    return (
      <Link
        href="/settings#mode"
        aria-label={`Режим: ${live ? "на живо" : "тренировка"}. Смяната става от Настройки.`}
        className={frame}
      >
        {body}
      </Link>
    );
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={live}
      aria-label={`Режим: ${live ? "на живо" : "тренировка"}. Натисни за смяна.`}
      disabled={busy}
      onClick={flip}
      className={cn(frame, "cursor-pointer disabled:cursor-wait")}
    >
      {body}
    </button>
  );
}
