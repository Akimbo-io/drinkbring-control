"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";

/**
 * "Генерирай сега" fires the same pipeline the morning cron runs.
 * Takes ~20-40s (7 feeds + one Claude call); today's digest is replaced.
 */
export function GenerateDigestButton() {
  const router = useRouter();
  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function run() {
    if (running) return;
    setRunning(true);
    setError(null);
    try {
      const res = await fetch("/api/digest/generate", { method: "POST" });
      const json = (await res.json()) as { ok?: boolean; error?: string; message?: string };
      if (res.status === 402) {
        // Out of credits — this message is ours (Bulgarian) and safe to show.
        setError(json.message ?? "Недостатъчно средства. Захрани от „Баланс“.");
        return;
      }
      if (!res.ok || !json.ok) {
        // json.error is a raw English dev string; never show it to the user.
        setError("Генерирането не успя. Опитай пак след малко.");
        return;
      }
      router.refresh();
    } catch {
      setError("Генерирането не успя. Провери интернет връзката и опитай пак.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      {error ? (
        <span
          role="alert"
          className="text-[11px] text-danger max-w-[18rem] truncate"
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
