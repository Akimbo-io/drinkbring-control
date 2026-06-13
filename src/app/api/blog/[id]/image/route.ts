/**
 * POST /api/blog/[id]/image — generate the AI hero image for a draft.
 *
 * Separate step from text generation so each request stays well inside the
 * 300s serverless cap (kie.ai alone can poll for ~4 minutes). On success the
 * body is re-rendered with the hero at the top + JSON-LD image set.
 */
import { NextResponse } from "next/server";
import { generateImage, rehostImage } from "@/lib/social-image";
import { rerenderPost } from "@/lib/blog-generate";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getAuthUser, unauthorized } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function heroPrompt(title: string, cluster: string | null): string {
  const subject = cluster ? `${title} (${cluster})` : title;
  return (
    `Editorial hero photograph for a premium Bulgarian drinks-magazine article titled "${subject}". ` +
    "Atmospheric lifestyle scene with bottles and glassware, shallow depth of field, " +
    "cinematic studio lighting, rich shadows, editorial drinks photography, premium brand aesthetic, " +
    "high detail, photorealistic, no text, no watermark, no logo, no people's faces."
  );
}

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getAuthUser())) return unauthorized();
  const { id } = await ctx.params;
  const postId = Number(id);
  if (!Number.isFinite(postId)) {
    return NextResponse.json({ error: "невалидно id" }, { status: 400 });
  }

  const sb = getSupabaseAdminClient();
  if (!sb) {
    return NextResponse.json({ error: "needs SUPABASE_SERVICE_ROLE_KEY configured" }, { status: 503 });
  }
  const { data: row, error } = await sb
    .from("blog_posts")
    .select("id, title, cluster, status")
    .eq("id", postId)
    .maybeSingle();
  if (error || !row) {
    return NextResponse.json({ error: error?.message ?? "статията не е намерена" }, { status: 404 });
  }
  if ((row as { status: string }).status === "published") {
    return NextResponse.json(
      { error: "статията е вече публикувана — смени изображението в CloudCart" },
      { status: 409 },
    );
  }

  const result = await generateImage(
    heroPrompt((row as { title: string }).title, (row as { cluster: string | null }).cluster),
    { size: "3:2" },
  );
  if ("error" in result) {
    return NextResponse.json({ ok: false, error: result.error }, { status: 502 });
  }

  // Re-host the temporary kie.ai URL to durable Storage before it gets baked
  // into the body + JSON-LD + cover_image_url. Fail-soft: falls back to the
  // kie.ai URL if Storage is unavailable.
  const heroUrl = await rehostImage(result.url, `blog/${postId}/hero`);

  const rer = await rerenderPost(postId, { heroUrl });
  if (!rer.ok) {
    return NextResponse.json(
      { ok: false, error: `изображението е готово (${heroUrl}), но рендерът се провали: ${rer.error}` },
      { status: 500 },
    );
  }
  return NextResponse.json({ ok: true, url: heroUrl, warnings: rer.warnings });
}
