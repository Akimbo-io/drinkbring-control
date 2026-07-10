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
import { getSupabaseSystemClient } from "@/lib/supabase/system";

export type StudioJobStatus =
  | "queued"
  | "running"
  | "ready"
  | "failed"
  | "cancelled";

/** The linked product's card fields, joined from `products` when available. */
export type StudioJobProduct = {
  name: string | null;
  image: string | null;
  price: number | null;
  currency: string | null;
  category: string | null;
  brand_name: string | null;
  sku: string | null;
};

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
  /** Joined product card (generated jobs only; null for manual uploads). */
  product?: StudioJobProduct | null;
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
      "id, product_id, product_name, status, beats, video_url, poster_url, duration_sec, error_message, created_at, finished_at, products(name, image, price, currency, category, brand_name, sku)",
    )
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  // Embedded `products` is a to-one join but supabase-js types it loosely —
  // normalize array|object|null into a single source-bottle card so the recents
  // grid can lead with the product the video was generated from.
  type Row = Omit<StudioJob, "product"> & {
    products: StudioJobProduct | StudioJobProduct[] | null;
  };
  return ((data ?? []) as Row[]).map(({ products, ...j }) => ({
    ...j,
    product: Array.isArray(products) ? (products[0] ?? null) : (products ?? null),
  }));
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
  // Finishing a job carries no actor attribution (only status/urls), and it runs
  // in contexts with NO user session: the local route's deferred close handler,
  // and the remote worker's /api/studio/complete webhook. Use the system client
  // (service-role first) so it works there and survives db/045 revoking anon on
  // studio_jobs_finish.
  const sb = await getSupabaseSystemClient();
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

/**
 * All postable videos: every job that is 'ready' AND has a video URL, newest
 * first. Used by the social video composer to let the operator pick a clip to
 * post. Returns both AI-generated jobs and manually uploaded videos (uploads are
 * stored as ready studio_jobs rows — see insertUploadedVideo).
 */
export async function getReadyStudioJobs(limit = 300): Promise<StudioJob[]> {
  const sb = await client();
  if (!sb) return [];
  const { data, error } = await sb
    .from("studio_jobs")
    .select(
      "id, product_id, product_name, status, beats, video_url, poster_url, duration_sec, error_message, created_at, finished_at, products(name, image, price, currency, category, brand_name, sku)",
    )
    .eq("status", "ready")
    .not("video_url", "is", null)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  // The embedded `products` resource is a to-one join, but supabase-js types it
  // loosely — normalize array|object|null into a single product card.
  type Row = Omit<StudioJob, "product"> & {
    products: StudioJobProduct | StudioJobProduct[] | null;
  };
  // Only absolute https URLs are postable. Jobs generated when Storage upload
  // was unavailable (local dev / legacy rows) store a RELATIVE path that Buffer
  // can't fetch and that fails draft creation — keep them out of the library.
  return ((data ?? []) as Row[])
    .filter((j) => typeof j.video_url === "string" && /^https:\/\//i.test(j.video_url))
    .map(({ products, ...j }) => ({
      ...j,
      product: Array.isArray(products) ? (products[0] ?? null) : (products ?? null),
    }));
}

/**
 * Register a user-uploaded video as a ready studio job so it shows up alongside
 * generated videos in the library. The file itself was already PUT straight to
 * the public `studio` bucket via a signed upload URL; here we just record the
 * row (service-role insert — studio_jobs has no anon write policy). beats=0
 * marks it as not pipeline-generated.
 */
export async function insertUploadedVideo(input: {
  id: string;
  name: string;
  videoUrl: string;
  posterUrl?: string | null;
}): Promise<boolean> {
  const sb = getSupabaseAdminClient();
  if (!sb) return false;
  const { error } = await sb.from("studio_jobs").insert({
    id: input.id,
    product_name: input.name,
    status: "ready",
    beats: 0,
    video_url: input.videoUrl,
    poster_url: input.posterUrl ?? null,
    finished_at: new Date().toISOString(),
  } as never);
  if (error) {
    console.error("insertUploadedVideo failed:", error.message);
    return false;
  }
  return true;
}

/** Slim shape for the background-tasks cards (mapped to a job in lib/jobs). */
export type ActiveStudioJob = {
  id: string;
  product_name: string | null;
  status: StudioJobStatus;
  video_url: string | null;
  created_at: string;
  finished_at: string | null;
};

/**
 * In-flight (and just-finished) studio video jobs for the current user, so the
 * unified tasks cards can show video generation alongside the other jobs. Scoped
 * by created_by; sweeps stale rows first. Kept separate from background_jobs (we
 * only surface them together, we don't merge the tables).
 */
export async function getActiveStudioJobs(): Promise<ActiveStudioJob[]> {
  const sb = await client();
  if (!sb) return [];
  await sb.rpc("studio_jobs_sweep_stale").then(
    () => {},
    () => {},
  );
  let userId: string | null = null;
  try {
    const { data } = await sb.auth.getUser();
    userId = data.user?.id ?? null;
  } catch {
    /* anon/server context without a user — show nothing rather than everyone's */
  }
  if (!userId) return [];
  const cutoff = new Date(Date.now() - 60_000).toISOString();
  const { data, error } = await sb
    .from("studio_jobs")
    .select("id, product_name, status, video_url, created_at, finished_at")
    .eq("created_by", userId)
    .or(`status.in.(queued,running),finished_at.gte.${cutoff}`)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) return [];
  return (data ?? []) as ActiveStudioJob[];
}
