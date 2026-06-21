/**
 * POST /api/blog/[id]/image — generate AI images for a draft.
 *
 * Generates TWO images in parallel via gpt-image-2:
 *   1. heroUrl      — in-article body image (bright, editorial, clean photo)
 *   2. thumbnailUrl — listing cover: a clean plate with the title (Cormorant Garamond)
 *                     and the DrinkBring logo composited on afterwards (lib/blog-cover)
 *
 * Both images are generated using real DrinkBring product photos as reference images
 * (via the /edits endpoint) so the actual bottles from the article appear in the composition.
 * Falls back to text-only generation if no catalog matches are found.
 *
 * Both are uploaded to Supabase Storage under SEO-friendly, slug-based object names.
 * rerenderPost() injects the hero into body_html; cover_image_url stores the cover
 * which the publish route later sends to CloudCart as the post image.
 */
import { NextResponse } from "next/server";
import {
  generateBlogHeroImage,
  generateBlogHeroImageWithRefs,
  buildBlogHeroPrompt,
  buildBlogThumbnailPrompt,
  extractBlogProducts,
  findCatalogProductImages,
} from "@/lib/social-image";
import { composeBlogCover } from "@/lib/blog-cover";
import { slugify } from "@/lib/blog-standard";
import { rerenderPost } from "@/lib/blog-generate";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { canAfford, insufficientCredits, recordUsage } from "@/lib/credits";
import { costOf, costOfUsd, UNIT_USD } from "@/lib/credits/pricing";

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

  const sb = getSupabaseAdminClient();
  if (!sb) {
    return NextResponse.json({ error: "needs SUPABASE_SERVICE_ROLE_KEY configured" }, { status: 503 });
  }
  const { data: row, error } = await sb
    .from("blog_posts")
    .select("id, slug, title, cluster, status, body_html")
    .eq("id", postId)
    .maybeSingle();
  if (error || !row) {
    return NextResponse.json({ error: error?.message ?? "статията не е намерена" }, { status: 404 });
  }
  if ((row as { status: string }).status === "published") {
    return NextResponse.json(
      { error: "статията вече е публикувана — смени изображението в CloudCart" },
      { status: 409 },
    );
  }

  const title = (row as { title: string }).title;
  const cluster = (row as { cluster: string | null }).cluster;
  const bodyHtml = (row as { body_html: string | null }).body_html ?? "";

  // SEO-friendly object names from the post slug (transliterated Cyrillic→Latin),
  // e.g. blog/42/top-uiskita-za-podaruk-cover.png instead of blog/42/thumbnail.png.
  const slugRaw = (row as { slug: string | null }).slug;
  const seoSlug = slugRaw && slugRaw.length > 0 ? slugRaw : slugify(title);
  const heroKey = `blog/${postId}/${seoSlug}`;
  const coverKey = `blog/${postId}/${seoSlug}-cover`;

  // Extract product names from body and find real catalog images to use as references.
  // This runs in parallel with nothing else since the image calls depend on the refs.
  const productNames = bodyHtml ? await extractBlogProducts(bodyHtml) : [];
  const refImageUrls = await findCatalogProductImages(productNames, cluster);

  // Pre-flight against the worst case (both images). Actual charge below is
  // computed from how many image calls truly succeeded.
  const estimate = costOf("blog.image");
  const gate = await canAfford(estimate.credits);
  if (!gate.ok) return insufficientCredits(gate);

  const hasRefs = refImageUrls.length > 0;
  const heroPrompt = buildBlogHeroPrompt(title, cluster, hasRefs);
  const thumbPrompt = buildBlogThumbnailPrompt(title, cluster, hasRefs);

  // Generate body hero + listing cover in parallel (gpt-image-2, b64 → Storage).
  // If we have catalog product images, use the /edits endpoint so real bottles appear.
  // The hero stays a clean photo; the cover gets the title + logo composited on
  // before upload via the transform hook (lib/blog-cover).
  const coverTransform = (buf: Buffer) => composeBlogCover(buf, title);
  const [heroResult, thumbResult] = await Promise.all([
    hasRefs
      ? generateBlogHeroImageWithRefs(heroPrompt, heroKey, refImageUrls)
      : generateBlogHeroImage(heroPrompt, heroKey),
    hasRefs
      ? generateBlogHeroImageWithRefs(thumbPrompt, coverKey, refImageUrls, { transform: coverTransform })
      : generateBlogHeroImage(thumbPrompt, coverKey, { transform: coverTransform }),
  ]);

  if ("error" in heroResult) {
    return NextResponse.json({ ok: false, error: heroResult.error }, { status: 502 });
  }
  const heroUrl = heroResult.url;
  // Thumbnail failure is non-fatal — fall back to reusing the hero
  const thumbnailUrl = "error" in thumbResult ? heroUrl : thumbResult.url;

  const rer = await rerenderPost(postId, { heroUrl });
  if (!rer.ok) {
    return NextResponse.json(
      { ok: false, error: `изображенията са готови, но рендерът се провали: ${rer.error}` },
      { status: 500 },
    );
  }

  // Store the thumbnail URL so publish route can push it to CloudCart
  if (sb) {
    await sb.from("blog_posts").update({ cover_image_url: thumbnailUrl } as never).eq("id", postId);
  }

  await logActivity({
    action: "blog.image",
    entityType: "blog_post",
    entityId: postId,
    entityLabel: title,
    status: "generated",
    metadata: { hasRefs, refs: refImageUrls.length },
  });

  // Charge for what actually ran: 1 image if the cover fell back to the hero,
  // 2 if both rendered; the /edits ref-input surcharge only when refs were used;
  // plus the gpt-4o-mini product extraction whenever the body was scanned.
  const imagesOk = 1 + (("error" in thumbResult) ? 0 : 1);
  const perImage = UNIT_USD.gptImage + (hasRefs ? UNIT_USD.gptImageRefSurcharge : 0);
  const rawUsd = imagesOk * perImage + (bodyHtml ? UNIT_USD.extract : 0);
  const charge = costOfUsd(rawUsd);
  await recordUsage({
    action: "blog.image",
    credits: charge.credits,
    rawUsd: charge.rawUsd,
    rawEur: charge.rawEur,
    entityType: "blog_post",
    entityId: postId,
    entityLabel: title,
    metadata: { images: imagesOk, hasRefs, refs: refImageUrls.length },
  });

  return NextResponse.json({ ok: true, hero_url: heroUrl, thumbnail_url: thumbnailUrl, warnings: rer.warnings });
}
