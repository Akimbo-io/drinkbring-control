"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";

/**
 * Triggers /api/cloudcart/resync and shows live page-by-page progress. Calls
 * router.refresh() at the end so /settings + every other server component
 * reading products picks up the new data.
 *
 * StrictMode-safe via inFlightRef.
 */
export function ResyncButton() {
  const router = useRouter();
  const [running, setRunning] = React.useState(false);
  const [pct, setPct] = React.useState<number | null>(null);
  const [detail, setDetail] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const inFlightRef = React.useRef(false);

  const run = React.useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setRunning(true);
    setPct(0);
    setDetail("Свързване с CloudCart…");
    setError(null);

    try {
      const res = await fetch("/api/cloudcart/resync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      if (!res.ok || !res.body)
        throw new Error("Синхронизацията не успя. Опитай отново след минута.");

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
            handleEvent(ev);
          } catch {
            // not JSON we care about
          }
        }
      }
      router.refresh();
    } catch (e) {
      // Cyrillic messages are ours; anything else is a raw network/server
      // string that must not reach the user.
      const m = (e as Error).message;
      setError(/[а-яА-Я]/.test(m) ? m : "Синхронизацията не успя. Опитай отново след минута.");
    } finally {
      inFlightRef.current = false;
      setRunning(false);
    }
  }, [router]);

  const handleEvent = (ev: Record<string, unknown>) => {
    if (ev.event === "start") {
      setDetail(`${ev.total} продукта, ${ev.pages} страници`);
      setPct(0);
    } else if (ev.event === "progress") {
      const page = ev.page as number;
      const pages = ev.pages as number;
      const upserted = ev.upserted as number;
      setPct(Math.round((page / pages) * 100));
      setDetail(`страница ${page}/${pages} · ${upserted} обновени`);
    } else if (ev.event === "done") {
      setPct(100);
      const upserted = ev.upserted as number;
      const dur = Math.round((ev.durationMs as number) / 1000);
      setDetail(`готово · ${upserted} обновени за ${dur}с`);
    } else if (ev.event === "error") {
      setError((ev.message as string) || "грешка");
    }
  };

  return (
    <div className="flex flex-col gap-1.5 items-end">
      <Button size="sm" onClick={run} disabled={running}>
        {running ? (
          <>
            <Icons.loader className="animate-spin" /> Синхронизира…
          </>
        ) : (
          <>
            <Icons.refresh /> Синхронизирай сега
          </>
        )}
      </Button>
      {(running || error || pct === 100) && (
        <div className="text-[11px] text-cream-faint">
          {error ? (
            <span className="text-danger">{error}</span>
          ) : pct != null ? (
            <span>
              {pct}% · {detail}
            </span>
          ) : null}
        </div>
      )}
    </div>
  );
}
