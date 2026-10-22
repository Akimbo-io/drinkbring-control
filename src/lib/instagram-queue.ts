/**
 * Instagram hand-off state machine for social_posts rows (see the marker
 * notes in instagram.ts).
 *
 *   approve (publish route)          cron tick (/api/cron/social-sync)
 *   ───────────────────────          ─────────────────────────────────
 *   future scheduled_at → ig:queued  ig:queued, due     → create container
 *   otherwise → create container     ig:container:<id>  → FINISHED: publish
 *                                                         IN_PROGRESS: wait
 *                                                         ERROR/EXPIRED: failed
 *
 * Instagram's content API has no scheduling of its own, so "scheduled" means
 * the next cron tick after scheduled_at.
 */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { logActivity } from "@/lib/activity-log";
import {
  containerMarker,
  createContainer,
  getContainerStatus,
  getPermalink,
  IG_QUEUED,
  isInstagramConfigured,
  parseMarker,
  planContainerStep,
  publishContainer,
} from "@/lib/instagram";

type SupabaseClient = NonNullable<ReturnType<typeof getSupabaseAdminClient>>;

const MEDIA_BUCKET = "media";
const VIDEO_EXT = /\.(mp4|mov|m4v|webm)(\?|$)/i;

export type IgPostRow = {
  id: number;
  caption: string | null;
  asset_url: string | null;
  scheduled_at: string | null;
  platform_post_id: string | null;
  studio_job: string | null;
};

export const isVideoUrl = (url: string | null) => Boolean(url && VIDEO_EXT.test(url));

/**
 * Meta accepts only JPEG for feed images, while our creatives are mostly PNG
 * (the badge transform emits PNG). Re-encode once to social/<id>/instagram.jpg
 * in public Storage and hand Meta that URL. A source that already is JPEG is
 * passed through untouched.
 */
export async function ensureJpegUrl(sb: SupabaseClient, sourceUrl: string, postId: number): Promise<string> {
  const res = await fetch(sourceUrl);
  if (!res.ok) throw new Error(`снимката на поста не се зарежда (HTTP ${res.status})`);
  const type = res.headers.get("content-type") ?? "";
  if (/jpe?g/i.test(type)) return sourceUrl;
  const img = await loadImage(Buffer.from(await res.arrayBuffer()));
  const canvas = createCanvas(img.width, img.height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff"; // JPEG has no alpha: flatten transparent areas onto white
  ctx.fillRect(0, 0, img.width, img.height);
  ctx.drawImage(img, 0, 0);
  const jpg = await canvas.encode("jpeg", 92);
  const key = `social/${postId}/instagram.jpg`;
  const { error } = await sb.storage.from(MEDIA_BUCKET).upload(key, jpg, { contentType: "image/jpeg", upsert: true });
  if (error) throw new Error(`качването на JPEG копието не успя: ${error.message}`);
  return `${sb.storage.from(MEDIA_BUCKET).getPublicUrl(key).data.publicUrl}?v=${Date.now()}`;
}

async function coverFor(sb: SupabaseClient, studioJob: string | null): Promise<string | undefined> {
  if (!studioJob) return undefined;
  const { data } = await sb.from("studio_jobs").select("poster_url").eq("id", studioJob).maybeSingle();
  return (data as { poster_url?: string | null } | null)?.poster_url ?? undefined;
}

export type AdvanceResult =
  | { kind: "published"; mediaId: string; permalink: string | null }
  | { kind: "processing" }
  | { kind: "failed"; reason: string };

/**
 * Create the container for a row and, if Meta finishes it within `waitMs`,
 * publish it straight away. Writes the row's new state. Images normally
 * publish in the same call; reels usually come back "processing" and the cron
 * finishes them.
 */
export async function startInstagramPost(sb: SupabaseClient, row: IgPostRow, waitMs = 20_000): Promise<AdvanceResult> {
  const caption = (row.caption ?? "").trim();
  if (!row.asset_url) return markFailed(sb, row, "Instagram изисква снимка или видео");
  let containerId: string;
  try {
    const video = isVideoUrl(row.asset_url);
    containerId = await createContainer({
      caption,
      imageUrl: video ? undefined : await ensureJpegUrl(sb, row.asset_url, row.id),
      videoUrl: video ? row.asset_url : undefined,
      coverUrl: video ? await coverFor(sb, row.studio_job) : undefined,
    });
  } catch (e) {
    return markFailed(sb, row, (e as Error).message);
  }
  const marker = containerMarker(containerId);
  await sb
    .from("social_posts")
    .update({ status: "scheduled", platform_post_id: marker, updated_at: new Date().toISOString() } as never)
    .eq("id", row.id);
  const deadline = Date.now() + waitMs;
  while (true) {
    const r = await advanceContainer(sb, { ...row, platform_post_id: marker }, containerId);
    if (r.kind !== "processing" || Date.now() + 3000 > deadline) return r;
    await new Promise((res) => setTimeout(res, 3000));
  }
}

/** One status check on an existing container; publishes or fails the row. */
async function advanceContainer(sb: SupabaseClient, row: IgPostRow, containerId: string): Promise<AdvanceResult> {
  let step;
  try {
    const s = await getContainerStatus(containerId);
    step = planContainerStep(s.code, s.detail);
  } catch {
    return { kind: "processing" }; // transient: try again next time
  }
  if (step.kind === "wait") return { kind: "processing" };
  if (step.kind === "fail") return markFailed(sb, row, step.reason);
  let mediaId: string;
  try {
    mediaId = await publishContainer(containerId);
  } catch (e) {
    return markFailed(sb, row, (e as Error).message);
  }
  const permalink = await getPermalink(mediaId);
  const { error } = await sb
    .from("social_posts")
    .update({
      status: "published",
      platform_post_id: mediaId,
      published_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } as never)
    .eq("id", row.id);
  if (error) console.error(`instagram #${row.id}: published as ${mediaId} but row update failed: ${error.message}`);
  await logActivity({
    action: "social.published",
    entityType: "social_post",
    entityId: row.id,
    summary: "Публикувано в Instagram",
    status: "done",
    url: permalink ?? undefined,
    metadata: { instagram_media_id: mediaId, permalink },
  });
  return { kind: "published", mediaId, permalink };
}

async function markFailed(sb: SupabaseClient, row: IgPostRow, reason: string): Promise<AdvanceResult> {
  await sb
    .from("social_posts")
    .update({ status: "failed", platform_post_id: null, updated_at: new Date().toISOString() } as never)
    .eq("id", row.id);
  await logActivity({
    action: "social.publish_failed",
    entityType: "social_post",
    entityId: row.id,
    summary: `Instagram не публикува поста: ${reason}`,
    status: "failed",
    metadata: { reason },
  });
  return { kind: "failed", reason };
}

export type IgQueueSummary = {
  checked: number;
  published: number;
  processing: number;
  failed: number;
  waiting: number;
  skipped?: string;
};

const BATCH = 5; // a queued row may wait ~15s on Meta; 5 stays inside the route's 120s

/** Cron step: start due queued posts and finish processing containers. */
export async function runInstagramQueue(): Promise<IgQueueSummary> {
  const summary: IgQueueSummary = { checked: 0, published: 0, processing: 0, failed: 0, waiting: 0 };
  if (!isInstagramConfigured()) return { ...summary, skipped: "INSTAGRAM_* not configured" };
  const sb = getSupabaseAdminClient();
  if (!sb) return { ...summary, skipped: "SUPABASE_SERVICE_ROLE_KEY not configured" };

  const { data, error } = await sb
    .from("social_posts")
    .select("id, caption, asset_url, scheduled_at, platform_post_id, studio_job")
    .eq("channel", "instagram")
    .eq("status", "scheduled")
    .like("platform_post_id", "ig:%")
    .order("scheduled_at", { ascending: true, nullsFirst: true })
    .limit(BATCH);
  if (error) throw new Error(error.message);

  const now = Date.now();
  for (const row of (data ?? []) as IgPostRow[]) {
    const m = parseMarker(row.platform_post_id);
    if (!m) continue;
    if (m.kind === "queued" && row.scheduled_at && Date.parse(row.scheduled_at) > now) {
      summary.waiting++;
      continue;
    }
    summary.checked++;
    const r = m.kind === "queued"
      ? await startInstagramPost(sb, row, 15_000)
      : await advanceContainer(sb, row, m.id);
    if (r.kind === "published") summary.published++;
    else if (r.kind === "failed") summary.failed++;
    else summary.processing++;
  }
  return summary;
}

export { IG_QUEUED };
