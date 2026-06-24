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
 * (auth + a pre-flight credit gate) AND the autonomous loop (system-metered)
 * run the exact same pipeline — an autonomous draft was born coverless without
 * this. The pure image work lives here; callers own auth, the spend gate,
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
      warnings: string[];
      meta: { imagesOk: number; hasRefs: boolean; refs: number };
      charge: Charge;
    }
  | { ok: false; error: string; status: number };

/**
 * Generate + store the hero and cover for a draft, inject the hero into the
 * body, and stamp cover_image_url. Returns the real image charge for the caller
 * to meter. Does NOT gate on credits (the interactive route pre-flights that;
 * the autonomous loop spends as system) and does NOT log activity.
 */
export async function generatePostImages(postId: number): Promise<PostImagesResult> {
  const sb = getSupabaseAdminClient();
  if (!sb) return { ok: false, error: "needs SUPABASE_SERVICE_ROLE_KEY configured", status: 503 };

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

  // SEO-friendly object names from the post slug (transliterated Cyrillic→Latin).
  const slugRaw = (row as { slug: string | null }).slug;
  const seoSlug = slugRaw && slugRaw.length > 0 ? slugRaw : slugify(title);
  const heroKey = `blog/${postId}/${seoSlug}`;
  const coverKey = `blog/${postId}/${seoSlug}-cover`;

  // Real catalog images as references so the actual bottles appear.
  const productNames = bodyHtml ? await extractBlogProducts(bodyHtml) : [];
  const refImageUrls = await findCatalogProductImages(productNames, cluster);
  const hasRefs = refImageUrls.length > 0;

  const heroPrompt = buildBlogHeroPrompt(title, cluster, hasRefs);
  const thumbPrompt = buildBlogThumbnailPrompt(title, cluster, hasRefs);

  // Hero (clean photo) + cover (title + logo composited on via the transform
  // hook) in parallel. With refs, the /edits endpoint puts the real bottles in.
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
  // Cover failure is non-fatal — fall back to reusing the hero.
  const thumbnailUrl = "error" in thumbResult ? heroUrl : thumbResult.url;

  const rer = await rerenderPost(postId, { heroUrl });
  if (!rer.ok) {
    return {
      ok: false,
      error: `изображенията са готови, но рендерът се провали: ${rer.error}`,
      status: 500,
    };
  }

  await sb.from("blog_posts").update({ cover_image_url: thumbnailUrl } as never).eq("id", postId);

  // Charge for what actually ran: 1 image if the cover fell back to the hero, 2
  // if both rendered; the /edits ref surcharge only with refs; plus the
  // gpt-4o-mini product extraction whenever the body was scanned.
  const imagesOk = 1 + ("error" in thumbResult ? 0 : 1);
  const perImage = UNIT_USD.gptImage + (hasRefs ? UNIT_USD.gptImageRefSurcharge : 0);
  const rawUsd = imagesOk * perImage + (bodyHtml ? UNIT_USD.extract : 0);
  const charge = costOfUsd(rawUsd);

  return {
    ok: true,
    title,
    heroUrl,
    thumbnailUrl,
    warnings: rer.warnings ?? [],
    meta: { imagesOk, hasRefs, refs: refImageUrls.length },
    charge,
  };
}
