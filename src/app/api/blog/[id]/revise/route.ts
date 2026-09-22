/**
 * POST /api/blog/[id]/revise — rewrite an existing DRAFT from free-text instructions.
 *
 * The „Пренапиши с AI" action in the edit modal: the operator types how they want
 * the post changed („по-кратко", „добави абзац за сервиране", „по-топъл тон") and
 * the model revises the CURRENT article IN PLACE (same id/slug/cover) instead of
 * writing a brand-new one. Product cards stay honest (rebuilt from the catalog),
 * the cover is kept. Published posts are allowed: the address never changes and
 * the rewritten body is synced into the shop (live mode gated).
 *
 * Costs the same as a fresh generation — gated on credits before the Claude call.
 */
import { NextResponse } from "next/server";
import { reviseBlogPost } from "@/lib/blog-generate";
import { syncPublishedPost } from "@/lib/blog-publish";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { canAfford, insufficientCredits, recordUsage } from "@/lib/credits";
import { costOf } from "@/lib/credits/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Body = { instructions?: string };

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

  const instructions = (body.instructions ?? "").trim();
  if (!instructions) {
    return NextResponse.json({ error: "напиши какво да променя в статията" }, { status: 400 });
  }
  if (instructions.length > 2000) {
    return NextResponse.json(
      { error: "указанията са твърде дълги (макс 2000 знака)" },
      { status: 400 },
    );
  }

  // Same price as a fresh article — block before spending a Claude call we can't pay for.
  const charge = costOf("blog.generate");
  const gate = await canAfford(charge.credits);
  if (!gate.ok) return insufficientCredits(gate);

  const result = await reviseBlogPost(postId, instructions);
  if (result.ok) {
    await logActivity({
      action: "blog.generate",
      entityType: "blog_post",
      entityId: postId,
      entityLabel: result.title ?? `статия ${postId}`,
      url: result.slug ? `https://drinkbring.com/article/${result.slug}` : null,
      status: "generated",
      metadata: {
        revised: true,
        instructions: instructions.slice(0, 200),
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
      entityLabel: result.title ?? `статия ${postId}`,
      metadata: { revised: true, words: result.wordCount },
    });
    const sync = await syncPublishedPost(postId, { reason: "пренаписана с AI" });
    return NextResponse.json({ ...result, sync }, { status: 200 });
  }
  return NextResponse.json(result, { status: 500 });
}
