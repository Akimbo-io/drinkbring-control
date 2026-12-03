/**
 * POST /api/social/generate-image  →  { post_id }
 *
 * Generates a real marketing image for a social post via kie.ai gpt4o-image,
 * then stores the result URL on social_posts.asset_url.
 *
 * - Reads the post's caption + linked product to build the prompt.
 * - Uses the service-role client: social_posts has no anon write policy, and a
 *   service-role write is server-only (the key never reaches the browser).
 * - Synchronous submit→poll (bounded to fit maxDuration: kie's 230s budget). For
 *   higher volume, move to the studio_jobs async pattern. Always kie.ai (this
 *   route never used OpenAI). Failures come back in plain Bulgarian.
 *
 * Cost note: each call spends kie.ai credits. Gated today by the dashboard
 * middleware (same as /api/catalog/enrich and /api/studio/generate); harden
 * with real auth in the auth pass.
 */
import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { generateImage } from "@/lib/kie";
import { buildPrompt, rehostImage } from "@/lib/social-image";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { canAfford, insufficientCredits, recordUsage } from "@/lib/credits";
import { costOf } from "@/lib/credits/pricing";
import { startJob, finishJob, failJob } from "@/lib/jobs";
import { imageErrorBg } from "@/lib/image-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  let body: { post_id?: string | number; job_id?: string };
  try {
    body = (await req.json()) as { post_id?: string | number; job_id?: string };
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const jobId =
    typeof body.job_id === "string" && body.job_id.length > 0
      ? body.job_id
      : null;

  const postId = Number(body.post_id);
  if (!Number.isFinite(postId)) {
    return NextResponse.json({ error: "post_id required" }, { status: 400 });
  }

  const sb = getSupabaseAdminClient();
  if (!sb) {
    return NextResponse.json(
      { error: "image generation needs SUPABASE_SERVICE_ROLE_KEY (and KIE_API_KEY) configured" },
      { status: 503 },
    );
  }

  // Load the post + (optional) linked product name for the prompt. The
  // service-role client is untyped, so cast the rows (same pattern the data
  // loaders use for their selects).
  const { data, error: postErr } = await sb
    .from("social_posts")
    .select("id, caption, product_id, asset_url, studio_job")
    .eq("id", postId)
    .maybeSingle();
  if (postErr) {
    return NextResponse.json({ error: `couldn't load post: ${postErr.message}` }, { status: 500 });
  }
  const post = data as {
    id: number;
    caption: string | null;
    product_id: number | null;
    asset_url: string | null;
    studio_job: string | null;
  } | null;
  if (!post) {
    return NextResponse.json({ error: "post not found" }, { status: 404 });
  }

  // Never overwrite a video post's asset with a generated image (the UI hides
  // the button, but a stale client / direct call must not lose the clip).
  const VIDEO_EXT = /\.(mp4|mov|m4v|webm)(\?|$)/i;
  if (post.studio_job || (post.asset_url && VIDEO_EXT.test(post.asset_url))) {
    return NextResponse.json(
      { error: "този пост е видео — генерирането на изображение е изключено" },
      { status: 409 },
    );
  }

  let productName: string | null = null;
  if (post.product_id != null) {
    const { data: product } = await sb
      .from("products")
      .select("name")
      .eq("id", post.product_id)
      .maybeSingle();
    productName = (product as { name: string | null } | null)?.name ?? null;
  }

  const charge = costOf("social.image");
  const gate = await canAfford(charge.credits);
  if (!gate.ok) return insufficientCredits(gate);

  // Register the background job only once the request has cleared every guard
  // (auth, video, credits) so it tracks just the actual generation work and the
  // client/tray can keep watching it after navigating away.
  if (jobId) {
    await startJob({
      id: jobId,
      kind: "social.image",
      label: `Правя изображение · пост #${postId}`,
      entityType: "social_post",
      entityId: String(postId),
    });
  }

  let assetUrl: string;
  try {
    const prompt = buildPrompt(productName, post.caption);
    const result = await generateImage(prompt);
    if ("error" in result) {
      console.error(`social image failed (post ${postId}): ${result.error}`);
      const msg = imageErrorBg(result.error);
      if (jobId) await failJob(jobId, msg);
      return NextResponse.json({ error: msg }, { status: 502 });
    }

    // Re-host the temporary kie.ai URL to durable Storage before persisting it —
    // a published post must not point at a URL that later expires. Fail-soft:
    // falls back to the kie.ai URL if Storage is unavailable.
    assetUrl = await rehostImage(result.url, `social/${postId}/creative`);

    const { error: updErr } = await sb
      .from("social_posts")
      .update({ asset_url: assetUrl } as never)
      .eq("id", postId);
    if (updErr) {
      // The image exists but we couldn't persist it — surface loudly, return the
      // URL anyway so the client can still display it.
      if (jobId) await failJob(jobId, `generated but not saved: ${updErr.message}`);
      return NextResponse.json(
        { ok: false, url: assetUrl, error: `generated but not saved: ${updErr.message}` },
        { status: 500 },
      );
    }

    if (jobId) {
      await finishJob({
        id: jobId,
        status: "ready",
        result: { asset_url: assetUrl },
      });
    }
  } catch (e) {
    if (jobId) await failJob(jobId, (e as Error).message);
    throw e;
  }

  await logActivity({
    action: "social.image",
    entityType: "social_post",
    entityId: postId,
    entityLabel: "Изображение за пост",
    status: "generated",
  });
  await recordUsage({
    action: "social.image",
    credits: charge.credits,
    rawUsd: charge.rawUsd,
    rawEur: charge.rawEur,
    entityType: "social_post",
    entityId: postId,
    entityLabel: "Изображение за пост",
  });
  return NextResponse.json({ ok: true, url: assetUrl });
}
