"use client";

/**
 * <AutonomousToggle> — the "Автономен режим" switch on /blog.
 *
 * Flips app_settings.blog_autonomous via /api/blog/autonomous (owner-only on the
 * server). The copy makes the current posture unmissable:
 *   - OFF                      → nothing automated.
 *   - ON + publishLive off     → SIMULATION (picks/prepares on schedule, nothing
 *                                goes live until the team enables real publishing).
 *   - ON + publishLive on      → fully live: writes AND publishes by itself.
 *
 * Workers see it read-only (the server rejects their POST anyway).
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { cn } from "@/lib/cn";
import { Icons } from "@/components/ui/icons";

export function AutonomousToggle({
  initialEnabled,
  publishLive,
  canToggle,
}: {
  initialEnabled: boolean;
  publishLive: boolean;
  canToggle: boolean;
}) {
  const router = useRouter();
  const [enabled, setEnabled] = React.useState(initialEnabled);
  const [saving, setSaving] = React.useState(false);

  const toggle = async () => {
    if (!canToggle || saving) return;
    const next = !enabled;
    setEnabled(next); // optimistic
    setSaving(true);
    try {
      const res = await fetch("/api/blog/autonomous", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || `HTTP ${res.status}`);
      }
      toast.success(
        next ? "Автономният режим е включен" : "Автономният режим е изключен",
      );
      router.refresh();
    } catch (e) {
      setEnabled(!next); // revert on failure
      toast.error("Неуспешна промяна", { description: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const tone: "off" | "sim" | "live" = !enabled ? "off" : publishLive ? "live" : "sim";
  const statusLabel =
    tone === "off" ? "Изключен" : tone === "live" ? "Активен · наживо" : "Активен · симулация";

  return (
    <div
      className={cn(
        "rounded-xl border px-4 py-3.5 transition-colors card-varnish",
        tone === "live"
          ? "border-brass/50 bg-brass/[0.04]"
          : tone === "sim"
            ? "border-warning/40 bg-warning/[0.04]"
            : "border-line",
      )}
    >
      <div className="flex items-start gap-3.5">
        <span
          className={cn(
            "mt-0.5 shrink-0 rounded-lg border p-2",
            enabled
              ? "border-brass/40 bg-brass/10 text-brass"
              : "border-line bg-surface-2 text-cream-faint",
          )}
        >
          <Icons.zap className="size-4" />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-cream">Автономен режим</span>
            <span
              className={cn(
                "inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-medium",
                tone === "off" && "bg-surface-2 text-cream-faint",
                tone === "sim" && "bg-warning/15 text-warning",
                tone === "live" && "bg-brass/15 text-brass",
              )}
            >
              {statusLabel}
            </span>
          </div>

          <p className="mt-1 max-w-2xl text-[12px] leading-relaxed text-cream-muted">
            {tone === "off"
              ? "Включи, за да работи блогът сам: следва календара, пише чисти чернови по каталога и ги публикува по график — без ръчна намеса."
              : tone === "live"
                ? "Системата сама пише статии по каталога и ги публикува наживо по графика. Качва само чисти чернови (с корица, без предупреждения), спазвайки седмичния таван."
                : "Системата избира и подготвя статии по графика, но нищо не се качва наживо. Това е симулация, докато екипът не включи реалното публикуване."}
          </p>

          {tone === "sim" ? (
            <p className="mt-1.5 text-[11px] text-cream-faint">
              Реалното публикуване се включва отделно (от техническия екип).
            </p>
          ) : null}
          {!canToggle ? (
            <p className="mt-1.5 text-[11px] text-cream-faint">
              Само собственик може да променя този режим.
            </p>
          ) : null}
        </div>

        {/* The switch */}
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Автономен режим"
          disabled={!canToggle || saving}
          onClick={toggle}
          className={cn(
            "relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors before:absolute before:-inset-2.5 before:content-['']",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60",
            "disabled:cursor-not-allowed disabled:opacity-60",
            enabled ? "border-brass bg-brass/80" : "border-line-strong bg-surface-2",
          )}
        >
          <span
            className={cn(
              "inline-block size-5 rounded-full bg-cream shadow transition-transform",
              enabled ? "translate-x-5" : "translate-x-0.5",
            )}
          />
        </button>
      </div>
    </div>
  );
}
