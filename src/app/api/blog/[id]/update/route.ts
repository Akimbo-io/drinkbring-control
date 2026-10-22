/**
 * POST /api/blog/[id]/update — push an edited, ALREADY-PUBLISHED article to the
 * live shop („Обнови на сайта“).
 *
 * Edits to a published post (SEO fields, „Пренапиши с AI“, [ДАННИ] fills) are
 * saved in the panel first; this route sends the stored version to CloudCart.
 * Thin wrapper over lib/blog-publish.updatePublishedBlogPost, which runs the
 * same gates as a first publish: [ДАННИ]/empty-body guards, live mode (dry run
 * when off), the „ – “ / <strong> polish and the Bulgarian proofread.
 *
 * Interactive gates owned here: auth + `confirmed: true`.
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { updatePublishedBlogPost } from "@/lib/blog-publish";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The proofread (one Claude call) runs before CloudCart is touched.
export const maxDuration = 300;

type Body = { confirmed?: boolean; dry_run?: boolean };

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
      { error: "confirmed:true required", hint: "this prevents accidental live updates" },
      { status: 400 },
    );
  }

  const result = await updatePublishedBlogPost(postId, { dryRun: body.dry_run === true });
  const { status, ...payload } = result;
  return NextResponse.json(payload, { status });
}
