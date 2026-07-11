"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";

/**
 * Per-row "Генерирай" button for the "Чака описание" stage. Generates an AI
 * description for a SINGLE product by posting its url to /api/catalog/enrich
 * ({ urls: [url] } targets exactly that product). Mirrors EnrichButton's NDJSON
 * streaming + StrictMode-safe inFlightRef, then router.refresh() so the row
 * leaves the no-desc stage once its description exists.
 *
 * `onGenerated` fires after a successful run — the table uses it to open the
 * review modal on this product, so the operator SEES the fresh text instead of
 * the row silently disappearing into the next stage.
 */
export function RowEnrichButton({
  url,
  name,
  onGenerated,
}: {
  url: string;
  name: string;
  onGenerated?: () => void;
}) {
  const router = useRouter();
  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const inFlightRef = React.useRef(false);

  const run = React.useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setRunning(true);
    setError(null);

    try {
      const jobId = crypto.randomUUID();
      const res = await fetch("/api/catalog/enrich", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ urls: [url], limit: 1, job_id: jobId }),
      });
      if (res.status === 402) {
        const data = (await res.json().catch(() => ({}))) as { message?: string };
        setError(data.message ?? "Няма кредити. Захрани от „Баланс“.");
        return;
      }
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let rowError: string | null = null;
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
            if (ev.event === "progress" && ev.ok === false) {
              rowError = (ev.error as string) ?? "грешка";
            } else if (ev.event === "done" && typeof ev.error === "string") {
              rowError = ev.error;
            }
          } catch {
            // skip non-JSON lines
          }
        }
      }
      if (rowError) {
        setError(rowError);
        return;
      }
      router.refresh();
      onGenerated?.();
    } catch (e) {
      setError((e as Error).message || "грешка");
    } finally {
      inFlightRef.current = false;
      setRunning(false);
    }
  }, [url, router, onGenerated]);

  return (
    <div className="flex items-center justify-end gap-2">
      {error ? (
        <span
          title={error}
          className="max-w-[40vw] break-words text-[11px] text-danger lg:max-w-[16ch] lg:truncate"
        >
          {error}
        </span>
      ) : null}
      <Button
        size="sm"
        onClick={run}
        disabled={running}
        aria-label={`Генерирай описание за ${name}`}
      >
        {running ? (
          <>
            <Icons.loader className="animate-spin" /> Пише…
          </>
        ) : (
          <>
            <Icons.wand /> Генерирай
          </>
        )}
      </Button>
    </div>
  );
}
