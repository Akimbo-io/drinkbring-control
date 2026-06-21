/**
 * POST /api/social/posts — create a DRAFT social post.
 *
 * Drafts are harmless: nothing reaches any platform until the operator
 * approves it through /api/social/publish. Uses the service-role client
 * because social_posts has no anon write policy (writes are server-only).
 */
import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHANNELS = ["facebook", "instagram", "tiktok", "youtube"] as const;
type Channel = (typeof CHANNELS)[number];

const MAX_CAPTION = 5000; // TikTok caps ~2.2k, IG 2.2k; 5k is a runaway guard

type CreateBody = {
  channel?: string;
  caption?: string;
  scheduled_at?: string | null;
  asset_url?: string | null;
  /** Links the post to the studio video it was created from (for the publish thumbnail). */
  studio_job?: string | null;
};

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  let body: CreateBody;
  try {
    body = (await req.json()) as CreateBody;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const channel = (body.channel ?? "").toLowerCase() as Channel;
  if (!CHANNELS.includes(channel)) {
    return NextResponse.json(
      { error: `channel must be one of: ${CHANNELS.join(", ")}` },
      { status: 400 },
    );
  }
  const caption = (body.caption ?? "").trim();
  if (!caption) {
    return NextResponse.json({ error: "caption required" }, { status: 400 });
  }
  if (caption.length > MAX_CAPTION) {
    return NextResponse.json(
      { error: `caption too long (${caption.length} > ${MAX_CAPTION})` },
      { status: 400 },
    );
  }
  let scheduledAt: string | null = null;
  if (body.scheduled_at) {
    const d = new Date(body.scheduled_at);
    if (Number.isNaN(d.getTime())) {
      return NextResponse.json({ error: "scheduled_at is not a valid date" }, { status: 400 });
    }
    if (d.getTime() < Date.now()) {
      return NextResponse.json({ error: "scheduled_at is in the past" }, { status: 400 });
    }
    scheduledAt = d.toISOString();
  }
  let assetUrl: string | null = null;
  if (body.asset_url) {
    try {
      const u = new URL(body.asset_url);
      if (u.protocol !== "https:") throw new Error("not https");
      assetUrl = u.toString();
    } catch {
      return NextResponse.json({ error: "asset_url must be a valid https URL" }, { status: 400 });
    }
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
    .insert({
      channel,
      status: "draft",
      caption,
      scheduled_at: scheduledAt,
      asset_url: assetUrl,
      studio_job: body.studio_job?.trim() || null,
    } as never)
    .select("id, channel, status, caption, scheduled_at, asset_url, studio_job")
    .single();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  await logActivity({
    action: "social.draft",
    entityType: "social_post",
    entityId: (data as { id: number }).id,
    entityLabel: `Чернова за ${channel}`,
    after: caption.slice(0, 140),
    status: "created",
    metadata: { channel },
  });
  return NextResponse.json({ ok: true, post: data }, { status: 201 });
}
