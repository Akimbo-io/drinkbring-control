/**
 * POST /api/blog/[id]/image — generate AI images (hero + cover) for a draft.
 *
 * Body `{ mode }`:
 *   "submit" — gate credits, fire the renders. kie.ai (default): returns
 *              { status: "submitted", job } at once. OpenAI mode: renders here and
 *              returns { status: "ready", hero_url, thumbnail_url }.
 *   "poll"   — `{ mode: "poll", job }`: { status: "pending", job } while kie works,
 *              { status: "ready", ... } once both images are stored (charged here).
 *   none     — legacy one-shot (waits for the renders inside this request).
 * The blog screen drives submit → poll every 5s (src/lib/blog-image-client.ts),
 * so a slow kie queue never times out a request. Errors are plain Bulgarian.
 *
 * Thin wrapper over lib/blog-image (shared with the blog crons). This route owns
 * the interactive bits: auth, the pre-flight credit gate, activity logging and
 * user-attributed metering.
 */
import { NextResponse } from "next/server";
import { generatePostImages, pollPostImages, submitPostImages, type PostImagesOk } from "@/lib/blog-image";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { canAfford, insufficientCredits, recordUsage } from "@/lib/credits";
import { costOf } from "@/lib/credits/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Log + meter a finished render (once, on the response that reports it ready). */
async function meter(postId: number, result: PostImagesOk) {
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
}

function ready(result: PostImagesOk) {
  return NextResponse.json({
    ok: true,
    status: "ready",
    hero_url: result.heroUrl,
    thumbnail_url: result.thumbnailUrl,
    warnings: result.warnings,
  });
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getAuthUser())) return unauthorized();
  const { id } = await ctx.params;
  const postId = Number(id);
  if (!Number.isFinite(postId)) {
    return NextResponse.json({ error: "невалидно id" }, { status: 400 });
  }
  const body = (await req.json().catch(() => ({}))) as { mode?: string; job?: string };

  if (body.mode === "poll") {
    const r = await pollPostImages(postId, String(body.job ?? ""));
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status });
    if (r.status === "pending") return NextResponse.json({ ok: true, status: "pending", job: r.job });
    await meter(postId, r);
    return ready(r);
  }

  // Pre-flight against the worst case (both images). The real charge is
  // computed from how many image calls actually succeeded.
  const estimate = costOf("blog.image");
  const gate = await canAfford(estimate.credits);
  if (!gate.ok) return insufficientCredits(gate);

  if (body.mode === "submit") {
    const r = await submitPostImages(postId);
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status });
    if (r.status === "submitted") return NextResponse.json({ ok: true, status: "submitted", job: r.job });
    await meter(postId, r);
    return ready(r);
  }

  const result = await generatePostImages(postId);
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
  }
  await meter(postId, result);
  return ready(result);
}
