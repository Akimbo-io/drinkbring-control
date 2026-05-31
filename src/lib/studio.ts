/**
 * Studio jobs loader + writers.
 *
 * - getStudioJobs() reads recent generations for the dashboard "Моите видеа".
 * - startStudioJob / finishStudioJob call SECURITY DEFINER RPCs (db/011) so the
 *   browser-anon server context can register its own job without a service-role
 *   key. The RPC enforces the row shape.
 */
import { getSupabaseServerClient } from "@/lib/supabase/server";

export type StudioJobStatus =
  | "queued"
  | "running"
  | "ready"
  | "failed"
  | "cancelled";

export type StudioJob = {
  id: string;
  product_id: number | null;
  product_name: string | null;
  status: StudioJobStatus;
  beats: number;
  video_url: string | null;
  poster_url: string | null;
  duration_sec: number | null;
  error_message: string | null;
  created_at: string;
  finished_at: string | null;
};

async function client() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  try {
    return await getSupabaseServerClient();
  } catch {
    return null;
  }
}

export async function getStudioJobs(limit = 12): Promise<StudioJob[]> {
  const sb = await client();
  if (!sb) return [];
  const { data, error } = await sb
    .from("studio_jobs")
    .select(
      "id, product_id, product_name, status, beats, video_url, poster_url, duration_sec, error_message, created_at, finished_at",
    )
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data ?? []) as StudioJob[];
}

export async function startStudioJob(input: {
  id: string;
  productUrl: string | null;
  productName: string;
  beats: number;
}): Promise<void> {
  const sb = await client();
  if (!sb) return;
  await sb.rpc("studio_jobs_start", {
    p_id: input.id,
    p_product_url: input.productUrl,
    p_product_name: input.productName,
    p_beats: input.beats,
  });
}

export async function finishStudioJob(input: {
  id: string;
  status: StudioJobStatus;
  videoUrl?: string | null;
  posterUrl?: string | null;
  durationSec?: number | null;
  errorMessage?: string | null;
  storyboard?: unknown;
}): Promise<void> {
  const sb = await client();
  if (!sb) return;
  await sb.rpc("studio_jobs_finish", {
    p_id: input.id,
    p_status: input.status,
    p_video_url: input.videoUrl ?? null,
    p_poster_url: input.posterUrl ?? null,
    p_duration_sec: input.durationSec ?? null,
    p_error_message: input.errorMessage ?? null,
    p_storyboard: input.storyboard ?? null,
  });
}
