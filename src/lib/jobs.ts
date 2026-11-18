/**
 * Background-job lifecycle wrapper - the generalized studio_jobs pattern.
 *
 * Every long-running generation registers a job here, runs server-side to
 * completion, and finishes it; the client watches the row (via useJob / the
 * tasks tray) instead of the request, so the work survives the operator
 * navigating away or reloading. See
 * docs/superpowers/specs/2026-06-21-background-jobs-design.md.
 *
 * All reads/writes fail-soft (return [] / null / no-op) when Supabase isn't
 * configured, mirroring src/lib/studio.ts.
 */
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getActiveStudioJobs } from "@/lib/studio";

export type JobStatus =
  | "queued"
  | "running"
  | "ready"
  | "failed"
  | "cancelled";

export type JobKind =
  | "social.caption"
  | "social.image"
  | "catalog.enrich"
  | "catalog.refine"
  | "digest"
  | "social.plan"
  | "competitor.refresh";

export type BackgroundJob = {
  id: string;
  kind: JobKind | string;
  status: JobStatus;
  label: string | null;
  result: unknown;
  entity_type: string | null;
  entity_id: string | null;
  progress: string | null;
  error_message: string | null;
  created_at: string;
  finished_at: string | null;
};

const COLS =
  "id, kind, status, label, result, entity_type, entity_id, progress, error_message, created_at, finished_at";

async function client() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  try {
    return await getSupabaseServerClient();
  } catch {
    return null;
  }
}

export async function startJob(input: {
  id: string;
  kind: JobKind;
  label: string;
  payload?: unknown;
  entityType?: string | null;
  entityId?: string | null;
}): Promise<void> {
  const sb = await client();
  if (!sb) return;
  // Fail-soft: a job that can't register just won't show in the tray; it must
  // never throw into the caller's route handler.
  try {
    await sb.rpc("background_jobs_start", {
      p_id: input.id,
      p_kind: input.kind,
      p_label: input.label,
      p_payload: input.payload ?? null,
      p_entity_type: input.entityType ?? null,
      p_entity_id: input.entityId ?? null,
    });
  } catch {
    /* ignore */
  }
}

export async function finishJob(input: {
  id: string;
  status: JobStatus;
  result?: unknown;
  progress?: string | null;
  errorMessage?: string | null;
}): Promise<void> {
  const sb = await client();
  if (!sb) return;
  // Fail-soft: never throw into the caller's route handler.
  try {
    await sb.rpc("background_jobs_finish", {
      p_id: input.id,
      p_status: input.status,
      p_result: input.result ?? null,
      p_progress: input.progress ?? null,
      p_error_message: input.errorMessage ?? null,
    });
  } catch {
    /* ignore */
  }
}

export async function failJob(id: string, message: string): Promise<void> {
  return finishJob({ id, status: "failed", errorMessage: message });
}

export async function getJob(id: string): Promise<BackgroundJob | null> {
  const sb = await client();
  if (!sb) return null;
  const { data, error } = await sb
    .from("background_jobs")
    .select(COLS)
    .eq("id", id)
    .maybeSingle();
  if (error) return null;
  return (data ?? null) as BackgroundJob | null;
}

/**
 * Active jobs for the current user: still running/queued, OR finished within
 * the last 60s (so the tray can flash done/failed before clearing). RLS scopes
 * rows to the caller. Sweeps stale 'running' rows first.
 */
export async function getActiveJobs(limit = 20): Promise<BackgroundJob[]> {
  const sb = await client();
  if (!sb) return [];
  await sb.rpc("background_jobs_sweep_stale").then(
    () => {},
    () => {},
  );
  const cutoff = new Date(Date.now() - 60_000).toISOString();
  const { data, error } = await sb
    .from("background_jobs")
    .select(COLS)
    .or(`status.in.(running,queued),finished_at.gte.${cutoff}`)
    .order("created_at", { ascending: false })
    .limit(limit);
  const own = error ? [] : ((data ?? []) as BackgroundJob[]);

  // Video generation lives in its own table (studio_jobs); surface in-flight
  // ones in the same cards. StudioJobStatus shares JobStatus's member names.
  const studio = await getActiveStudioJobs();
  const studioJobs: BackgroundJob[] = studio.map((j) => ({
    id: j.id,
    kind: "studio.video",
    status: j.status,
    label: j.product_name ? `Видео · ${j.product_name}` : "Видео",
    result: j.video_url ? { video_url: j.video_url } : null,
    entity_type: "studio_job",
    entity_id: j.id,
    progress: null,
    error_message: null,
    created_at: j.created_at,
    finished_at: j.finished_at,
  }));

  return [...own, ...studioJobs]
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .slice(0, limit);
}
