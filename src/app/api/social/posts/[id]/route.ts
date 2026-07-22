/**
 * DELETE /api/social/posts/[id] — discard a post that never went out.
 *
 * Only `draft` and `failed` rows can be deleted. A `scheduled` row has ALREADY
 * been handed to Buffer (it carries platform_post_id, see /api/social/publish),
 * so deleting it here would delete our record while Buffer still publishes it —
 * the row would vanish and the post would appear anyway. `published` is history
 * and is likewise kept.
 *
 * This is the escape hatch for the drafts Студио creates automatically: one per
 * selected channel on every „Публикация" render.
 */
import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Statuses that never reached a platform, so removing the row removes the post. */
const DELETABLE = ["draft", "failed"];

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getAuthUser())) return unauthorized();
  const { id } = await ctx.params;
  const postId = Number(id);
  if (!Number.isFinite(postId)) {
    return NextResponse.json({ error: "невалидно id" }, { status: 400 });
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
    .delete()
    .eq("id", postId)
    .in("status", DELETABLE)
    .select("id, channel, caption")
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) {
    return NextResponse.json(
      { error: "публикацията не е намерена или вече е предадена за публикуване" },
      { status: 409 },
    );
  }

  const row = data as { id: number; channel: string; caption: string | null };
  await logActivity({
    action: "social.draft",
    entityType: "social_post",
    entityId: row.id,
    entityLabel: `Чернова за ${row.channel}`,
    before: (row.caption ?? "").slice(0, 140),
    status: "deleted",
    metadata: { channel: row.channel },
  });
  return NextResponse.json({ ok: true });
}
