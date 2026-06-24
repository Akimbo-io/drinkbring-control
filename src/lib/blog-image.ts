/**
 * Blog cover + hero generation — the shared image step.
 *
 * Generates TWO images in parallel via gpt-image-2:
 *   1. heroUrl      — in-article body image (bright, editorial, clean photo)
 *   2. thumbnailUrl — listing cover: a clean plate with the title (Cormorant
 *                     Garamond) + the DrinkBring logo composited on (lib/blog-cover)
 *
 * Both use real DrinkBring product photos as reference images (via /edits) so the
 * actual bottles from the article appear; falls back to text-only generation when
 * no catalog matches are found. Images are stored to Supabase Storage under
 * SEO-friendly, slug-based object names. rerenderPost() injects the hero into
 * body_html; cover_image_url stores the cover the publish route later sends to
 * CloudCart as the post image.
 *
 * Extracted from the /api/blog/[id]/image route so BOTH the interactive route
 * (with auth + a credit gate) AND the daily auto-draft cron (system-metered,
 * fail-soft) run the exact same pipeline — a coverless cron draft was the gap
 * this closes. The pure image work lives here; callers own auth, the spend gate,
 * activity logging and metering (each attributes the charge to a user or system).
 */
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
import { costOfUsd, UNIT_USD, type Charge } from "@/lib/credits/pricing";

export type PostImagesResult =
  | {
      ok: true;
      title: string;
      heroUrl: string;
      thumbnailUrl: string;
      warnings?: string[];
      /** Real charge for what actually ran — callers record it (user or system). */
      charge: Charge;
      meta: { imagesOk: number; hasRefs: boolean; refs: number };
    }
  | {
      ok: false;
      error: string;
      /** HTTP status hint so the route can map it; the cron just treats !ok as
       *  "no cover this time" and ships the draft text-only. */
      status: number;
    };

/**
 * Generate and attach the cover + in-article hero for one DRAFT post.
 *
 * Does NOT authenticate or gate on credits — that belongs to the caller (the
 * route gates interactive spend; the cron meters system spend without blocking).
 * Returns the computed charge so the caller records usage with the right actor.
 */
export async function generatePostImages(postId: number): Promise<PostImagesResult> {
  const sb = getSupabaseAdminClient();
  if (!sb) {
    return { ok: false, error: "needs SUPABASE_SERVICE_ROLE_KEY configured", status: 503 };
  }

  const { data: row, error } = await sb
    .from("blog_posts")
    .select("id, slug, title, cluster, status, body_html")
    .eq("id", postId)
    .maybeSingle();
  if (error || !row) {
    return { ok: false, error: error?.message ?? "статията не е намерена", status: 404 };
  }
  if ((row as { status: string }).status === "published") {
    return {
      ok: false,
      error: "статията вече е публикувана — смени изображението в CloudCart",
      status: 409,
    };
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
  const productNames = bodyHtml ? await extractBlogProducts(bodyHtml) : [];
  const refImageUrls = await findCatalogProductImages(productNames, cluster);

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
    return { ok: false, error: heroResult.error, status: 502 };
  }
  const heroUrl = heroResult.url;
  // Thumbnail failure is non-fatal — fall back to reusing the hero.
  const thumbnailUrl = "error" in thumbResult ? heroUrl : thumbResult.url;

  const rer = await rerenderPost(postId, { heroUrl });
  if (!rer.ok) {
    return {
      ok: false,
      error: `изображенията са готови, но рендерът се провали: ${rer.error}`,
      status: 500,
    };
  }

  // Store the thumbnail URL so the publish route can push it to CloudCart.
  await sb.from("blog_posts").update({ cover_image_url: thumbnailUrl } as never).eq("id", postId);

  // Charge for what actually ran: 1 image if the cover fell back to the hero,
  // 2 if both rendered; the /edits ref-input surcharge only when refs were used;
  // plus the gpt-4o-mini product extraction whenever the body was scanned.
  const imagesOk = 1 + ("error" in thumbResult ? 0 : 1);
  const perImage = UNIT_USD.gptImage + (hasRefs ? UNIT_USD.gptImageRefSurcharge : 0);
  const rawUsd = imagesOk * perImage + (bodyHtml ? UNIT_USD.extract : 0);
  const charge = costOfUsd(rawUsd);

  return {
    ok: true,
    title,
    heroUrl,
    thumbnailUrl,
    warnings: rer.warnings,
    charge,
    meta: { imagesOk, hasRefs, refs: refImageUrls.length },
  };
}
