/**
 * POST /api/blog/[id]/rerender — re-render an existing post's body from its
 * stored doc (NO AI call, no credit charge) and, with { "push_live": true },
 * PATCH the re-rendered body onto its live CloudCart post.
 *
 * Used to roll a pure-template change (e.g. the source-note footer) onto the
 * existing articles. Product cards are rebuilt from the current catalog, so
 * prices stay honest.
 */
import { NextResponse } from "next/server";
import { rerenderPost } from "@/lib/blog-generate";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Body = { push_live?: boolean };

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getAuthUser())) return unauthorized();
  const { id } = await ctx.params;
  const postId = Number(id);
  if (!Number.isFinite(postId)) {
    return NextResponse.json({ error: "невалидно id" }, { status: 400 });
  }

  let body: Body = {};
  try {
    body = (await req.json()) as Body;
  } catch {
    // empty/no body is fine — defaults to no live push
  }

  const result = await rerenderPost(postId, { pushLive: body.push_live === true });
  if (result.ok && result.ccPatched) {
    await logActivity({
      action: "blog.publish",
      entityType: "blog_post",
      entityId: postId,
      status: "published",
      mode: "на живо",
      metadata: { rerender: true },
    });
  }
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
