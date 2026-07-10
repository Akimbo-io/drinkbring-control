"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { useJob } from "@/hooks/use-job";

/**
 * "Генерирай сега" fires the same pipeline the morning cron runs.
 * Takes ~20-40s (7 feeds + one Claude call); today's digest is replaced.
 *
 * Runs as a background job: we mint a job id, POST it, and watch the job row
 * via useJob, so the generation survives navigating away or reloading (the
 * global tray keeps it visible). The POST response is only used to surface an
 * immediate rejection (e.g. out of credits); the result arrives via the job.
 */
export function GenerateDigestButton() {
  const router = useRouter();
  const [running, setRunning] = React.useState(false);
  const [activeJobId, setActiveJobId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  // The result lands via the job (not this POST response), so it survives the
  // operator navigating away; the sidebar cards keep it visible meanwhile.
  useJob(activeJobId, {
    onReady: () => {
      router.refresh();
      setRunning(false);
      setActiveJobId(null);
    },
    onError: () => {
      setError("Генерирането не успя. Опитай пак след малко.");
      setRunning(false);
      setActiveJobId(null);
    },
  });

  async function run() {
    if (running) return;
    setRunning(true);
    setError(null);
    const jobId = crypto.randomUUID();
    try {
      const res = await fetch("/api/digest/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_id: jobId }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; message?: string };
      if (res.status === 402) {
        // Out of credits — this message is ours (Bulgarian) and safe to show.
        setError(json.message ?? "Недостатъчно средства. Захрани от „Баланс“.");
        setRunning(false);
        return;
      }
      if (!res.ok || !json.ok) {
        // json.error is a raw English dev string; never show it to the user.
        setError("Генерирането не успя. Опитай пак след малко.");
        setRunning(false);
        return;
      }
      // Success arrives via the job row, not this response. Keep the spinner
      // running; the useJob effect clears it when the job is ready.
      setActiveJobId(jobId);
    } catch {
      setError("Генерирането не успя. Провери интернет връзката и опитай пак.");
      setRunning(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {error ? (
        <span
          role="alert"
          className="w-full text-right text-[11px] text-danger sm:w-auto sm:max-w-[18rem] sm:truncate sm:text-left"
          title={error}
        >
          {error}
        </span>
      ) : null}
      <Button size="sm" onClick={run} disabled={running}>
        {running ? (
          <>
            <Icons.loader className="animate-spin" /> Генерира се...
          </>
        ) : (
          <>
            <Icons.refresh /> Генерирай сега
          </>
        )}
      </Button>
    </div>
  );
}
