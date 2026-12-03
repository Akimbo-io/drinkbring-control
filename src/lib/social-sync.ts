/**
 * Publish-state sync: bring social_posts rows that were handed to Buffer
 * ("scheduled" + platform_post_id) up to date with what Buffer actually did.
 *
 * Until now nothing wrote status='published' or 'failed': once the operator
 * approved a post it sat in „Насрочени" forever, and a post Buffer could not
 * publish (expired channel token, rejected video) never surfaced. This runs
 * from /api/cron/social-sync (pg_cron, every 30 min) and asks Buffer for each
 * open hand-off, one call at a time (Buffer's rate windows are per key).
 *
 * The mapping is a pure function so it can be unit tested without Buffer:
 * scripts/_social-sync.test.mts.
 */
import { getPost, isBufferConfigured, type BufferPost } from "@/lib/buffer";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { logActivity } from "@/lib/activity-log";

export type OpenHandoff = {
  id: number;
  channel: string;
  status: string;
  platform_post_id: string | null;
  scheduled_at: string | null;
};

export type StatusUpdate =
  | { kind: "published"; published_at: string }
  | { kind: "failed"; reason: string }
  | { kind: "unchanged" }
  | { kind: "missing" };

/** What a Buffer post state means for our row. */
export function planStatusUpdate(post: BufferPost | null): StatusUpdate {
  if (!post) return { kind: "missing" };
  if (post.status === "sent") {
    return { kind: "published", published_at: post.sentAt ?? new Date().toISOString() };
  }
  if (post.status === "error") {
    return { kind: "failed", reason: post.error?.message?.trim() || "Buffer не успя да публикува поста" };
  }
  return { kind: "unchanged" };
}

export type SyncSummary = {
  ok: boolean;
  checked: number;
  published: number;
  failed: number;
  missing: number;
  unchanged: number;
  errors: string[];
  skipped?: string;
};

const BATCH = 60;      // one cron tick; the rest waits for the next
const PAUSE_MS = 250;  // gentle on Buffer's 15-minute window

export async function syncScheduledPosts(): Promise<SyncSummary> {
  const summary: SyncSummary = { ok: true, checked: 0, published: 0, failed: 0, missing: 0, unchanged: 0, errors: [] };
  if (!isBufferConfigured()) {
    return { ...summary, skipped: "BUFFER_API_KEY not configured" };
  }
  const sb = getSupabaseAdminClient();
  if (!sb) return { ...summary, ok: false, skipped: "SUPABASE_SERVICE_ROLE_KEY not configured" };

  const { data, error } = await sb
    .from("social_posts")
    .select("id, channel, status, platform_post_id, scheduled_at")
    .eq("status", "scheduled")
    .not("platform_post_id", "is", null)
    .not("platform_post_id", "like", "ig:%") // direct Instagram hand-offs: instagram-queue.ts
    .order("scheduled_at", { ascending: true, nullsFirst: true })
    .limit(BATCH);
  if (error) return { ...summary, ok: false, errors: [error.message] };

  const rows = (data ?? []) as OpenHandoff[];
  for (const row of rows) {
    summary.checked++;
    let post: BufferPost | null = null;
    try {
      post = await getPost(row.platform_post_id as string);
    } catch (e) {
      summary.errors.push(`#${row.id}: ${(e as Error).message}`);
      continue;
    }
    const plan = planStatusUpdate(post);
    if (plan.kind === "published") {
      const { error: upErr } = await sb
        .from("social_posts")
        .update({ status: "published", published_at: plan.published_at, updated_at: new Date().toISOString() } as never)
        .eq("id", row.id)
        .eq("status", "scheduled");
      if (upErr) { summary.errors.push(`#${row.id}: ${upErr.message}`); continue; }
      summary.published++;
      await logActivity({
        action: "social.published",
        entityType: "social_post",
        entityId: row.id,
        summary: `Публикувано в ${row.channel}`,
        status: "done",
        metadata: { buffer_post_id: row.platform_post_id, external_link: post?.externalLink ?? null },
      });
    } else if (plan.kind === "failed") {
      const { error: upErr } = await sb
        .from("social_posts")
        .update({ status: "failed", updated_at: new Date().toISOString() } as never)
        .eq("id", row.id)
        .eq("status", "scheduled");
      if (upErr) { summary.errors.push(`#${row.id}: ${upErr.message}`); continue; }
      summary.failed++;
      await logActivity({
        action: "social.publish_failed",
        entityType: "social_post",
        entityId: row.id,
        summary: `Buffer не публикува поста в ${row.channel}: ${plan.reason}`,
        status: "failed",
        metadata: { buffer_post_id: row.platform_post_id, reason: plan.reason },
      });
    } else if (plan.kind === "missing") {
      summary.missing++;
    } else {
      summary.unchanged++;
    }
    await new Promise((r) => setTimeout(r, PAUSE_MS));
  }
  summary.ok = summary.errors.length === 0;
  return summary;
}
