"use client";

/**
 * Client hooks for the background-job system.
 *
 * useJob(id, handlers?) - poll one job until a terminal status. Returns
 *   { status, progress, result, error } for inline UI, and fires the optional
 *   handlers (onReady / onError / onSettled) ONCE from inside the poll callback
 *   when the job settles. Consumers react via the handlers instead of writing a
 *   useEffect that setState()s on the returned status, which both keeps the call
 *   sites tiny and avoids the repo's react-hooks/set-state-in-effect rule.
 * useActiveJobs() - poll the current user's active jobs; drives the sidebar cards.
 *
 * Polling (not realtime) keeps it simple and robust; intervals stop on unmount
 * and once a terminal status is seen. setState only happens inside async
 * callbacks, never synchronously in an effect body.
 */
import * as React from "react";
import type { BackgroundJob, JobStatus } from "@/lib/jobs";

const TERMINAL = new Set<JobStatus>(["ready", "failed", "cancelled"]);

export type JobHandlers = {
  onReady?: (result: unknown, job: BackgroundJob) => void;
  onError?: (message: string | null, job: BackgroundJob) => void;
  onSettled?: (job: BackgroundJob) => void;
};

export function useJob(id: string | null, handlers?: JobHandlers) {
  const [job, setJob] = React.useState<BackgroundJob | null>(null);
  // Latest-ref so handler identity changes don't re-subscribe the poller. Set in
  // an effect (not during render) to satisfy the repo's react-hooks/refs rule;
  // handlers only fire after >=2s of polling, well after this commits.
  const handlersRef = React.useRef(handlers);
  React.useEffect(() => {
    handlersRef.current = handlers;
  });

  React.useEffect(() => {
    if (!id) return;
    let cancelled = false;
    let fired = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const stop = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };
    const settle = (j: BackgroundJob) => {
      if (fired) return;
      fired = true;
      const h = handlersRef.current;
      if (j.status === "ready") h?.onReady?.(j.result, j);
      else if (j.status === "failed" || j.status === "cancelled")
        h?.onError?.(j.error_message, j);
      h?.onSettled?.(j);
    };
    const tick = async () => {
      try {
        const res = await fetch(`/api/jobs/${id}`);
        const data = (await res.json()) as { job: BackgroundJob | null };
        if (cancelled) return;
        setJob(data.job);
        if (data.job && TERMINAL.has(data.job.status)) {
          stop();
          settle(data.job);
        }
      } catch {
        /* transient - keep polling */
      }
    };
    void tick();
    timer = setInterval(tick, 2000);
    return () => {
      cancelled = true;
      stop();
    };
  }, [id]);

  // Only surface the row that belongs to the current id (avoids showing a stale
  // job after the id changes or is cleared).
  const current = id && job?.id === id ? job : null;
  return {
    status: current?.status ?? null,
    progress: current?.progress ?? null,
    result: current?.result ?? null,
    error: current?.error_message ?? null,
  };
}

export function useActiveJobs() {
  const [jobs, setJobs] = React.useState<BackgroundJob[]>([]);
  const [nonce, setNonce] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        const res = await fetch("/api/jobs");
        const data = (await res.json()) as { jobs: BackgroundJob[] };
        if (!cancelled) setJobs(data.jobs ?? []);
      } catch {
        /* transient - keep polling */
      }
    };
    void tick();
    const timer = setInterval(tick, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [nonce]);

  return { jobs, refresh: () => setNonce((n) => n + 1) };
}
