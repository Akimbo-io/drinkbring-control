"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";

/**
 * Kicks /api/catalog/enrich and streams NDJSON progress. Disables itself while
 * a run is in flight (StrictMode-safe via inFlightRef). Calls router.refresh()
 * at the end so the dashboard catalog-progress card picks up the new state.
 */
export function EnrichButton({ batchSize = 10 }: { batchSize?: number }) {
  const router = useRouter();
  const [running, setRunning] = React.useState(false);
  const [progress, setProgress] = React.useState<{ done: number; total: number } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const inFlightRef = React.useRef(false);

  const run = React.useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setRunning(true);
    setProgress(null);
    setError(null);

    try {
      const jobId = crypto.randomUUID();
      const res = await fetch("/api/catalog/enrich", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ limit: batchSize, job_id: jobId }),
      });
      if (res.status === 402) {
        const data = (await res.json().catch(() => ({}))) as { message?: string };
        setError(data.message ?? "Недостатъчно средства. Захрани от „Баланс“.");
        return;
      }
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          try {
            const ev = JSON.parse(line) as Record<string, unknown>;
            if (ev.event === "start") {
              setProgress({ done: 0, total: (ev.total as number) ?? 0 });
            } else if (ev.event === "progress") {
              setProgress({
                done: (ev.done as number) ?? 0,
                total: (ev.total as number) ?? 0,
              });
            }
          } catch {
            // skip non-JSON lines
          }
        }
      }
      router.refresh();
    } catch (e) {
      setError((e as Error).message || "грешка");
    } finally {
      inFlightRef.current = false;
      setRunning(false);
    }
  }, [batchSize, router]);

  return (
    <div className="flex items-center gap-2">
      {running && progress ? (
        <span className="text-[11px] text-cream-faint mono-num">
          {progress.done} / {progress.total || "?"}
        </span>
      ) : null}
      {error ? (
        <span className="text-[11px] text-danger break-words max-w-[20ch] lg:truncate">{error}</span>
      ) : null}
      <Button size="sm" onClick={run} disabled={running}>
        {running ? (
          <>
            <Icons.loader className="animate-spin" /> Пише…
          </>
        ) : (
          <>
            <Icons.wand /> Обогати {batchSize} продукта с AI
          </>
        )}
      </Button>
    </div>
  );
}
