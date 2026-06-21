"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { useJob } from "@/hooks/use-job";

/**
 * "Обнови" on /competitors — triggers a real re-scrape + re-match of the
 * working competitor shops via POST /api/competitors/refresh, then re-pulls
 * the page so the table, KPIs and per-shop dots reflect the fresh data.
 *
 * The scan runs as a background job, so it survives the operator navigating
 * away or reloading: the POST mints a job_id, and the result (and the page
 * re-pull) arrives via useJob, not the POST response. The global tray shows
 * the run on any page. The button holds a spinner with an honest "до 2-3 мин"
 * label and stays disabled while the job runs. A 429 cooldown is shown calmly,
 * not as an error.
 */
export function RefreshPricesButton() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [activeJobId, setActiveJobId] = React.useState<string | null>(null);
  // The result lands via the job, not the POST: when the job finishes, re-pull
  // the server component (table, KPIs, dots) and release the button.
  useJob(activeJobId, {
    onReady: () => router.refresh(),
    onSettled: () => {
      setActiveJobId(null);
      setBusy(false);
    },
  });

  async function run() {
    if (busy) return;
    setBusy(true);
    const jobId = crypto.randomUUID();
    const pending = toast.loading("Сканирам цените…", {
      description: "Проверявам конкурентните магазини. Това отнема до 2-3 минути.",
    });
    try {
      const res = await fetch("/api/competitors/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_id: jobId }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 429) {
        toast.message("Цените са пресни", {
          id: pending,
          description: data.message ?? "Наскоро е правено сканиране. Изчакай малко.",
        });
        setBusy(false);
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
        setBusy(false);
        return;
      }

      toast.success("Цените са обновени", {
        id: pending,
        description: `${data.pricesWritten ?? 0} цени записани от ${data.scraped ?? 0} прегледани оферти.`,
      });
      // Drive the page re-pull and busy release off the job, so the work
      // survives even if the POST connection is dropped mid-flight.
      setActiveJobId(jobId);
    } catch (e) {
      toast.error("Сканирането се провали", {
        id: pending,
        description: (e as Error).message || "Връзката прекъсна. Опитай отново.",
      });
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
