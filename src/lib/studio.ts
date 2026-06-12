/**
 * Studio jobs loader + writers.
 *
 * - getStudioJobs() reads recent generations for the dashboard "Моите видеа";
 *   it first sweeps zombie rows (jobs whose server died mid-generation) via
 *   the SECURITY DEFINER RPC from db/028.
 * - startStudioJob / finishStudioJob call SECURITY DEFINER RPCs (db/011) so the
 *   browser-anon server context can register its own job without a service-role
 *   key. The RPC enforces the row shape.
 * - uploadStudioArtifacts() copies final.mp4 + poster.jpg from the local
 *   /public/studio/jobs/<id>/ folder into the public `studio` Storage bucket
 *   so videos survive server restarts, re-clones, and Vercel's ephemeral FS.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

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
  // Fail out zombie running/queued rows (server died mid-generation) so the
  // list never shows an eternal "Генерира" card. Best-effort.
  await sb.rpc("studio_jobs_sweep_stale").then(
    () => {},
    () => {},
  );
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

/**
 * Upload a finished job's artifacts to the public `studio` Storage bucket.
 * Returns the public URLs, or null when the file/bucket isn't available
 * (caller falls back to the local /studio/jobs/... path).
 */
export async function uploadStudioArtifacts(jobId: string): Promise<{
  videoUrl: string | null;
  posterUrl: string | null;
}> {
  const none = { videoUrl: null, posterUrl: null };
  const sb = getSupabaseAdminClient();
  if (!sb) return none;
  const dir = join(process.cwd(), "public", "studio", "jobs", jobId);

  async function put(
    file: string,
    contentType: string,
  ): Promise<string | null> {
    const path = join(dir, file);
    if (!existsSync(path)) return null;
    try {
      const body = readFileSync(path);
      const key = `jobs/${jobId}/${file}`;
      const { error } = await sb!.storage
        .from("studio")
        .upload(key, body, { contentType, upsert: true });
      if (error) {
        console.error(`studio storage upload failed (${key}):`, error.message);
        return null;
      }
      return sb!.storage.from("studio").getPublicUrl(key).data.publicUrl;
    } catch (e) {
      console.error(`studio storage upload error (${file}):`, (e as Error).message);
      return null;
    }
  }

  return {
    videoUrl: await put("final.mp4", "video/mp4"),
    posterUrl: await put("poster.jpg", "image/jpeg"),
  };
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
