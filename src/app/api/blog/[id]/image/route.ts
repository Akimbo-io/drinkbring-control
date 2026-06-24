/**
 * POST /api/blog/[id]/image — generate AI images for a draft.
 *
 * Thin wrapper over lib/blog-image.generatePostImages (the shared image step,
 * also run by the daily auto-draft cron). This route owns the interactive bits:
 * auth, the pre-flight credit gate, activity logging and user-attributed
 * metering. The actual image pipeline (hero + cover, refs, compositing, storage,
 * body re-render) lives in the lib so both callers stay in lock-step.
 */
import { NextResponse } from "next/server";
import { generatePostImages } from "@/lib/blog-image";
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

  // Pre-flight against the worst case (both images). The real charge below is
  // computed from how many image calls actually succeeded.
  const estimate = costOf("blog.image");
  const gate = await canAfford(estimate.credits);
  if (!gate.ok) return insufficientCredits(gate);

  const result = await generatePostImages(postId);
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
  }

  await logActivity({
    action: "blog.image",
    entityType: "blog_post",
    entityId: postId,
    entityLabel: result.title,
    status: "generated",
    metadata: { hasRefs: result.meta.hasRefs, refs: result.meta.refs },
  });

  await recordUsage({
    action: "blog.image",
    credits: result.charge.credits,
    rawUsd: result.charge.rawUsd,
    rawEur: result.charge.rawEur,
    entityType: "blog_post",
    entityId: postId,
    entityLabel: result.title,
    metadata: { images: result.meta.imagesOk, hasRefs: result.meta.hasRefs, refs: result.meta.refs },
  });

  return NextResponse.json({
    ok: true,
    hero_url: result.heroUrl,
    thumbnail_url: result.thumbnailUrl,
    warnings: result.warnings,
  });
}
