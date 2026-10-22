/**
 * POST /api/blog/[id]/publish — the approval gate of the blog agent.
 *
 * Pushes ONE reviewed article to CloudCart (Marketing → Blog → Articles).
 * Thin wrapper over lib/blog-publish.publishBlogPost (shared with the autonomous
 * loop). This route owns the interactive gates:
 *
 *   1. Auth required.
 *   2. `confirmed: true` required (prevents accidental publishes).
 *
 * The shared core enforces the rest: the BLOG_PUBLISH_ENABLED env master switch
 * (dry-run when off), the already-published 409, and the [ДАННИ] / empty-body
 * guards, plus the text gate (dash/<strong> polish + Bulgarian proofread). The article lands ACTIVE (visible on the site the instant it lands);
 * pass activate:false only to stage it hidden for a manual flip in CloudCart.
 * Никога не auto-publish тук — човек преглежда и решава (the autonomous loop is
 * the separate, opt-in path).
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { publishBlogPost } from "@/lib/blog-publish";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300; // proofread (one Claude call) runs before the CloudCart POST

type Body = { confirmed?: boolean; dry_run?: boolean; activate?: boolean };

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getAuthUser())) return unauthorized();
  const { id } = await ctx.params;
  const postId = Number(id);
  if (!Number.isFinite(postId)) {
    return NextResponse.json({ error: "невалидно id" }, { status: 400 });
  }
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  if (body.confirmed !== true) {
    return NextResponse.json(
      { error: "confirmed:true required", hint: "this prevents accidental publishes" },
      { status: 400 },
    );
  }

  const result = await publishBlogPost(postId, {
    // Active immediately by default, so a live publish is visible on the site at
    // once (no manual CloudCart activation). Send activate:false to stage hidden.
    dryRun: body.dry_run === true,
    activate: body.activate !== false,
  });

  // Surface the structured result with its HTTP status. `status` is internal —
  // strip it from the JSON body the client receives.
  const { status, ...payload } = result;
  return NextResponse.json(payload, { status });
}
