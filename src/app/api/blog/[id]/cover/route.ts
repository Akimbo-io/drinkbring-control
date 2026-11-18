/**
 * POST /api/blog/[id]/cover — „Смени корицата“ with one of our product photos.
 *
 * Body: { imageUrl } — a product image from our catalog (the editor offers the
 * photos of the products in the article, or any product found by search). The
 * photo is copied into our storage and used as the hero + the titled listing
 * cover (lib/blog-image setCoverFromProductPhoto). Drafts only; no AI, no charge.
 * The AI route („Нова корица с AI“) stays /api/blog/[id]/image.
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { setCoverFromProductPhoto } from "@/lib/blog-image";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getAuthUser())) return unauthorized();
  const { id } = await ctx.params;
  const postId = Number(id);
  if (!Number.isFinite(postId)) {
    return NextResponse.json({ error: "невалидно id" }, { status: 400 });
  }
  let imageUrl = "";
  try {
    imageUrl = String(((await req.json()) as { imageUrl?: unknown }).imageUrl ?? "").trim();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  if (!/^https:\/\//i.test(imageUrl) || imageUrl.length > 1000) {
    return NextResponse.json({ error: "Избери снимка на продукт." }, { status: 400 });
  }

  const result = await setCoverFromProductPhoto(postId, imageUrl);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  await logActivity({
    action: "blog.image",
    entityType: "blog_post",
    entityId: postId,
    entityLabel: `Статия №${postId}`,
    summary: "Корицата е сменена със снимка на продукт",
    status: "generated",
    metadata: { source: "product-photo" },
  });
  return NextResponse.json({ ok: true, heroUrl: result.heroUrl, coverUrl: result.coverUrl });
}
