"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";

/**
 * "Обнови" on /competitors — triggers a real re-scrape + re-match of the
 * working competitor shops via POST /api/competitors/refresh, then re-pulls
 * the page so the table, KPIs and per-shop dots reflect the fresh data.
 *
 * The scan takes a couple of minutes (it hits live competitor sites), so the
 * button holds a spinner with an honest "до 2-3 мин" label and stays disabled
 * for the duration. Results land as a toast; a 429 cooldown is shown calmly,
 * not as an error.
 */
export function RefreshPricesButton() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);

  async function run() {
    if (busy) return;
    setBusy(true);
    const pending = toast.loading("Сканирам цените…", {
      description: "Проверявам конкурентните магазини. Това отнема до 2-3 минути.",
    });
    try {
      const res = await fetch("/api/competitors/refresh", { method: "POST" });
      const data = await res.json().catch(() => ({}));

      if (res.status === 429) {
        toast.message("Цените са пресни", {
          id: pending,
          description: data.message ?? "Наскоро е правено сканиране. Изчакай малко.",
        });
        return;
      }
      if (!res.ok || data.ok === false) {
        const detail =
          data.stages
            ?.filter((s: { ok: boolean }) => !s.ok)
            .map((s: { stage: string; error?: string }) => `${s.stage}: ${s.error ?? "грешка"}`)
            .join(" · ") ||
          data.message ||
          data.error ||
          "Сканирането не завърши успешно.";
        toast.error("Сканирането се провали", { id: pending, description: detail });
        return;
      }

      toast.success("Цените са обновени", {
        id: pending,
        description: `${data.pricesWritten ?? 0} цени записани от ${data.scraped ?? 0} прегледани оферти.`,
      });
      // Re-pull the server component so the table, KPIs and dots refresh.
      router.refresh();
    } catch (e) {
      toast.error("Сканирането се провали", {
        id: pending,
        description: (e as Error).message || "Връзката прекъсна. Опитай отново.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button variant="secondary" size="sm" disabled={busy} onClick={run}>
      {busy ? <Icons.loader className="animate-spin" /> : <Icons.refresh />}
      {busy ? "Сканирам… (до 2-3 мин)" : "Обнови"}
    </Button>
  );
}
