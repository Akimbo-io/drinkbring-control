/**
 * POST /api/blog/[id]/proofread — „Провери правописа".
 *
 * Runs the polish pass (Bulgarian proofread + glossary + Frina's dash rule)
 * over the stored article and re-renders it in place: same id, slug, cover and
 * products. Works on drafts and on published posts; a published post's new
 * body is synced into the shop right after (live mode gated).
 *
 * Cheaper than a rewrite (the prose goes in and comes back, nothing is
 * composed) — priced as blog.proofread, gated on credits before the call.
 */
import { NextResponse } from "next/server";
import { proofreadPost } from "@/lib/blog-generate";
import { syncPublishedPost } from "@/lib/blog-publish";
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

  const charge = costOf("blog.proofread");
  const gate = await canAfford(charge.credits);
  if (!gate.ok) return insufficientCredits(gate);

  const result = await proofreadPost(postId);
  if (!result.ok) return NextResponse.json(result, { status: 500 });

  await logActivity({
    action: "blog.generate",
    entityType: "blog_post",
    entityId: postId,
    entityLabel: result.title ?? `статия ${postId}`,
    url: result.slug ? `https://drinkbring.com/article/${result.slug}` : null,
    status: "generated",
    summary: `Правописна проверка: ${result.changed} поправени полета`,
    metadata: { proofread: true, changed: result.changed },
  });
  await recordUsage({
    action: "blog.proofread",
    credits: charge.credits,
    rawUsd: charge.rawUsd,
    rawEur: charge.rawEur,
    entityType: "blog_post",
    entityId: postId,
    entityLabel: result.title ?? `статия ${postId}`,
    metadata: { changed: result.changed },
  });
  const sync = await syncPublishedPost(postId, { reason: "правописна проверка" });
  return NextResponse.json({ ...result, sync }, { status: 200 });
}
