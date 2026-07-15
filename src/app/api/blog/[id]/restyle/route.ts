/**
 * POST /api/blog/[id]/restyle — rewrite an existing post's prose into the new
 * sommelier voice IN PLACE (structure, product picks, slug and SEO title all
 * preserved). For a post that is already live, the rewrite is PATCHed onto its
 * existing CloudCart article (same URL) when live mode is on.
 *
 * One-shot maintenance action for the 2026-07-13 voice change. Costs the same
 * as a generation (one Claude call), so it is credit-gated like regenerate.
 */
import { NextResponse } from "next/server";
import { restyleBlogPost } from "@/lib/blog-generate";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { canAfford, insufficientCredits, recordUsage } from "@/lib/credits";
import { costOf } from "@/lib/credits/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getAuthUser())) return unauthorized();
  const { id } = await ctx.params;
  const postId = Number(id);
  if (!Number.isFinite(postId)) {
    return NextResponse.json({ error: "невалидно id" }, { status: 400 });
  }

  // Same price as a fresh article — block before spending a Claude call we can't pay for.
  const charge = costOf("blog.generate");
  const gate = await canAfford(charge.credits);
  if (!gate.ok) return insufficientCredits(gate);

  const result = await restyleBlogPost(postId);
  if (result.ok) {
    await logActivity({
      action: "blog.generate",
      entityType: "blog_post",
      entityId: postId,
      entityLabel: result.title ?? `пост ${postId}`,
      url: result.slug ? `https://drinkbring.com/article/${result.slug}` : null,
      status: result.ccPatched ? "published" : "generated",
      metadata: {
        restyled: true,
        published: result.published === true,
        ccPatched: result.ccPatched === true,
        words: result.wordCount,
      },
    });
    await recordUsage({
      action: "blog.generate",
      credits: charge.credits,
      rawUsd: charge.rawUsd,
      rawEur: charge.rawEur,
      entityType: "blog_post",
      entityId: postId,
      entityLabel: result.title ?? `пост ${postId}`,
      metadata: { restyled: true },
    });
  }
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
