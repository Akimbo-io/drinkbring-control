/**
 * POST /api/social/publish — the approval gate of the publishing sub-agent.
 *
 * Hands one APPROVED post to Buffer, which publishes it on the connected
 * channel (Facebook / Instagram / TikTok). Gated like every other
 * outbound write in this dashboard:
 *
 *   1. Auth required.
 *   2. `confirmed: true` required.
 *   3. Master env switch SOCIAL_PUBLISH_ENABLED must be "true" for a live
 *      hand-off; otherwise (or with dry_run:true) it simulates and reports
 *      exactly what WOULD be sent.
 *   4. The post's channel must resolve to a connected Buffer channel.
 *
 * Instagram goes DIRECT to Meta when INSTAGRAM_* is configured (no Buffer):
 * see instagram.ts / instagram-queue.ts. Other channels still use Buffer.
 *
 * On success the row gets status='scheduled' + platform_post_id (Buffer post
 * id). With scheduled_at in the future Buffer publishes at that exact time;
 * without it the post joins the channel's Buffer queue. Never bulk — one
 * post per call.
 */
import { NextResponse } from "next/server";
import { isBufferConfigured, listChannels, createPost } from "@/lib/buffer";
import { isInstagramConfigured } from "@/lib/instagram";
import { IG_QUEUED, isVideoUrl, startInstagramPost } from "@/lib/instagram-queue";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { isLiveMode } from "@/lib/app-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60; // Instagram: a reel may be polled ~20s before the cron takes over

const VIDEO_EXT = /\.(mp4|mov|m4v|webm)(\?|$)/i;

type PublishBody = {
  post_id?: number;
  confirmed?: boolean;
  dry_run?: boolean;
};

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  let body: PublishBody;
  try {
    body = (await req.json()) as PublishBody;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const postId = Number(body.post_id);
  if (!Number.isFinite(postId)) {
    return NextResponse.json({ error: "post_id required" }, { status: 400 });
  }
  if (body.confirmed !== true) {
    return NextResponse.json(
      { error: "confirmed:true required", hint: "this prevents accidental publishes" },
      { status: 400 },
    );
  }

  const sb = getSupabaseAdminClient();
  if (!sb) {
    return NextResponse.json(
      { error: "needs SUPABASE_SERVICE_ROLE_KEY configured" },
      { status: 503 },
    );
  }
  const { data, error } = await sb
    .from("social_posts")
    .select("id, channel, status, caption, asset_url, scheduled_at, platform_post_id, studio_job")
    .eq("id", postId)
    .maybeSingle();
  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? "post not found" }, { status: 404 });
  }
  const post = data as {
    id: number;
    channel: string;
    status: string;
    caption: string | null;
    asset_url: string | null;
    scheduled_at: string | null;
    platform_post_id: string | null;
    studio_job: string | null;
  };

  if (post.platform_post_id) {
    return NextResponse.json(
      { error: `вече е предаден за публикуване (${post.platform_post_id})` },
      { status: 409 },
    );
  }
  const caption = (post.caption ?? "").trim();
  if (!caption) {
    return NextResponse.json({ error: "постът няма текст" }, { status: 422 });
  }
  if (post.channel === "viber") {
    return NextResponse.json(
      { error: "Viber не се поддържа от Buffer — публикувай ръчно" },
      { status: 422 },
    );
  }

  if (post.channel === "instagram" && isInstagramConfigured()) {
    return publishToInstagram(sb, post, caption, body.dry_run === true);
  }

  if (!isBufferConfigured()) {
    return NextResponse.json(
      {
        error:
          "BUFFER_API_KEY не е конфигуриран. Свържи каналите в Buffer и добави личния API ключ в env.",
      },
      { status: 503 },
    );
  }

  // Resolve the Buffer channel for this platform.
  let channelId: string | null = null;
  let channelName: string | null = null;
  let channelWarning: string | null = null;
  try {
    const channels = await listChannels();
    const matches = channels.filter(
      (c) => c.service.toLowerCase() === post.channel,
    );
    if (matches.length === 0) {
      return NextResponse.json(
        {
          error: `няма свързан ${post.channel} канал в Buffer — свържи го от publish.buffer.com`,
          connected: channels.map((c) => c.service),
        },
        { status: 422 },
      );
    }
    channelId = matches[0].id;
    channelName = matches[0].displayName ?? matches[0].name;
    if (matches.length > 1) {
      channelWarning = `няколко ${post.channel} канала в Buffer — използван е "${channelName}"`;
    }
    if (matches[0].isQueuePaused) {
      channelWarning = `${channelWarning ? channelWarning + "; " : ""}опашката на канала е НА ПАУЗА в Buffer`;
    }
  } catch (e) {
    return NextResponse.json(
      { error: `Buffer недостъпен: ${(e as Error).message}` },
      { status: 502 },
    );
  }

  // Media: by URL extension — .mp4/.mov → video, anything else → image.
  const isVideo = post.asset_url ? VIDEO_EXT.test(post.asset_url) : false;
  const dueAt =
    post.scheduled_at && new Date(post.scheduled_at).getTime() > Date.now()
      ? new Date(post.scheduled_at).toISOString()
      : undefined;

  // For a video posted from the studio library, hand Buffer the clip's poster as
  // the cover frame (Instagram/Reels expect a thumbnail). Best-effort.
  let thumbnailUrl: string | undefined;
  if (isVideo && post.studio_job) {
    const { data: job } = await sb
      .from("studio_jobs")
      .select("poster_url")
      .eq("id", post.studio_job)
      .maybeSingle();
    const poster = (job as { poster_url?: string | null } | null)?.poster_url;
    if (poster) thumbnailUrl = poster;
  }

  const plan = {
    post_id: post.id,
    buffer_channel: channelName,
    buffer_channel_id: channelId,
    text_preview: caption.slice(0, 140),
    asset: post.asset_url ? (isVideo ? "video" : "image") : "none",
    when: dueAt ?? "следващ свободен слот в опашката",
    warning: channelWarning,
  };

  const channelLabel = `Публикация в ${channelName ?? post.channel}`;
  const liveEnabled = await isLiveMode();
  if (body.dry_run === true || !liveEnabled) {
    await logActivity({
      action: "social.publish",
      entityType: "social_post",
      entityId: post.id,
      entityLabel: channelLabel,
      after: caption.slice(0, 140),
      mode: "проба",
      status: "dry_run",
      metadata: { channel: post.channel },
    });
    return NextResponse.json({
      ok: true,
      dry_run: true,
      reason: body.dry_run === true ? "requested" : "тренировъчен режим (live_mode off)",
      plan,
    });
  }

  // Live hand-off to Buffer.
  let bufferPostId: string;
  try {
    const res = await createPost({
      channelId: channelId!,
      text: caption,
      imageUrl: post.asset_url && !isVideo ? post.asset_url : undefined,
      videoUrl: post.asset_url && isVideo ? post.asset_url : undefined,
      thumbnailUrl,
      dueAt,
    });
    bufferPostId = res.id;
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: (e as Error).message, plan },
      { status: 502 },
    );
  }

  const { error: updErr } = await sb
    .from("social_posts")
    .update({
      status: "scheduled",
      platform_post_id: bufferPostId,
    } as never)
    .eq("id", post.id);
  if (updErr) {
    // The post IS in Buffer but our row didn't update — surface loudly so
    // nobody re-publishes a duplicate.
    console.error("publish ok but row update failed:", updErr.message);
    return NextResponse.json(
      {
        ok: false,
        published_but_not_marked: true,
        buffer_post_id: bufferPostId,
        error: `Постът е в Buffer (id ${bufferPostId}), но статусът тук не се обнови: ${updErr.message}. НЕ публикувай повторно.`,
      },
      { status: 500 },
    );
  }

  await logActivity({
    action: "social.publish",
    entityType: "social_post",
    entityId: post.id,
    entityLabel: channelLabel,
    after: caption.slice(0, 140),
    mode: "на живо",
    status: "published",
    metadata: { channel: post.channel, buffer_post_id: bufferPostId },
  });

  return NextResponse.json({ ok: true, dry_run: false, buffer_post_id: bufferPostId, plan });
}

/* ── Instagram, direct to Meta ─────────────────────────────────────────── */

type PostRow = {
  id: number;
  channel: string;
  caption: string | null;
  asset_url: string | null;
  scheduled_at: string | null;
  platform_post_id: string | null;
  studio_job: string | null;
};

async function publishToInstagram(
  sb: NonNullable<ReturnType<typeof getSupabaseAdminClient>>,
  post: PostRow,
  caption: string,
  dryRun: boolean,
) {
  if (!post.asset_url) {
    return NextResponse.json(
      { error: "Instagram изисква снимка или видео: добави визия към поста" },
      { status: 422 },
    );
  }
  const later =
    post.scheduled_at && new Date(post.scheduled_at).getTime() > Date.now()
      ? new Date(post.scheduled_at).toISOString()
      : null;
  const plan = {
    post_id: post.id,
    channel: "Instagram (директно)",
    text_preview: caption.slice(0, 140),
    asset: isVideoUrl(post.asset_url) ? "video" : "image",
    when: later ?? "веднага",
    warning: null,
  };

  const liveEnabled = await isLiveMode();
  if (dryRun || !liveEnabled) {
    await logActivity({
      action: "social.publish",
      entityType: "social_post",
      entityId: post.id,
      entityLabel: "Публикация в Instagram",
      after: caption.slice(0, 140),
      mode: "проба",
      status: "dry_run",
      metadata: { channel: "instagram" },
    });
    return NextResponse.json({
      ok: true,
      dry_run: true,
      reason: dryRun ? "requested" : "тренировъчен режим (live_mode off)",
      plan,
    });
  }

  await logActivity({
    action: "social.publish",
    entityType: "social_post",
    entityId: post.id,
    entityLabel: "Публикация в Instagram",
    after: caption.slice(0, 140),
    mode: "на живо",
    status: later ? "scheduled" : "published",
    metadata: { channel: "instagram", scheduled_at: later },
  });

  // Instagram's API cannot schedule: park the row and let the cron start it
  // on the first tick after scheduled_at.
  if (later) {
    const { error } = await sb
      .from("social_posts")
      .update({ status: "scheduled", platform_post_id: IG_QUEUED } as never)
      .eq("id", post.id);
    if (error) return NextResponse.json({ ok: false, error: error.message, plan }, { status: 500 });
    return NextResponse.json({ ok: true, dry_run: false, instagram: "queued", plan });
  }

  const r = await startInstagramPost(sb, { ...post, caption });
  if (r.kind === "failed") {
    return NextResponse.json({ ok: false, error: r.reason, plan }, { status: 502 });
  }
  return NextResponse.json({
    ok: true,
    dry_run: false,
    instagram: r.kind, // "published" or "processing" (a reel: the cron finishes it)
    permalink: r.kind === "published" ? r.permalink : null,
    plan,
  });
}
