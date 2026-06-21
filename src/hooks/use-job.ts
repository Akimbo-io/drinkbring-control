"use client";

/**
 * Client hooks for the background-job system.
 *
 * useJob(id)      - poll one job until a terminal status; drives inline UI that
 *                   updates when the generation finishes.
 * useActiveJobs() - poll the current user's active jobs; drives the global tray.
 *
 * Polling (not realtime) keeps it simple and robust; both stop their interval on
 * unmount. setState happens only inside async callbacks (never synchronously in
 * the effect body) to satisfy the repo's react-hooks lint rules.
 */
import * as React from "react";
import type { BackgroundJob, JobStatus } from "@/lib/jobs";

const TERMINAL = new Set<JobStatus>(["ready", "failed", "cancelled"]);

export function useJob(id: string | null) {
  const [job, setJob] = React.useState<BackgroundJob | null>(null);

  React.useEffect(() => {
    if (!id) return;
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const stop = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };
    const tick = async () => {
      try {
        const res = await fetch(`/api/jobs/${id}`);
        const data = (await res.json()) as { job: BackgroundJob | null };
        if (cancelled) return;
        setJob(data.job);
        if (data.job && TERMINAL.has(data.job.status)) stop();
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

  return {
    status: job?.status ?? null,
    progress: job?.progress ?? null,
    result: job?.result ?? null,
    error: job?.error_message ?? null,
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
