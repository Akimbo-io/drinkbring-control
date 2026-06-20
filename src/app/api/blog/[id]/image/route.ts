/**
 * POST /api/blog/[id]/image — generate AI images for a draft.
 *
 * Generates TWO images in parallel via gpt-image-2:
 *   1. heroUrl      — themed scene featuring the real DrinkBring bottles via reference
 *                     photos (the /edits endpoint); no text overlay.
 *   2. thumbnailUrl — pure atmospheric MOOD scene (NO product references); title and
 *                     DrinkBring logo are composited on afterwards (lib/blog-cover).
 *
 * Both scenes come from the article's Claude-authored briefs (doc.thumbnail_scene /
 * doc.body_scene), falling back to a per-cluster scene.  Old posts get scenes
 * backfilled lazily via generateScenesForPost() before images are generated.
 *
 * Both are uploaded to Supabase Storage under SEO-friendly, slug-based object names.
 * rerenderPost() injects the hero into body_html; cover_image_url stores the cover
 * which the publish route later sends to CloudCart as the post image.
 */
import { NextResponse } from "next/server";
import {
  generateBlogHeroImage,
  generateBlogHeroImageWithRefs,
  extractBlogProducts,
  findCatalogProductImages,
} from "@/lib/social-image";
import { buildBlogHeroPrompt, buildBlogThumbnailPrompt } from "@/lib/blog-image-prompts";
import { composeBlogCover } from "@/lib/blog-cover";
import { slugify } from "@/lib/blog-standard";
import { rerenderPost, generateScenesForPost } from "@/lib/blog-generate";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getAuthUser, unauthorized } from "@/lib/auth";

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
    .select("id, slug, title, cluster, status, body_html, doc")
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
  const doc = (row as { doc: import("@/lib/blog-generate").BlogDoc | null }).doc ?? null;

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

  // Prefer Claude's per-article scenes; backfill old posts that lack them.
  let thumbnailScene = doc?.thumbnail_scene ?? null;
  let bodyScene = doc?.body_scene ?? null;
  if (!thumbnailScene || !bodyScene) {
    const plain = bodyHtml.replace(/<[^>]+>/g, " ");
    const scenes = await generateScenesForPost(title, plain);
    if (scenes) {
      thumbnailScene = thumbnailScene ?? scenes.thumbnail_scene;
      bodyScene = bodyScene ?? scenes.body_scene;
      // Persist back into doc so we never pay for this twice.
      if (doc) {
        await sb
          .from("blog_posts")
          .update({ doc: { ...doc, thumbnail_scene: thumbnailScene, body_scene: bodyScene } } as never)
          .eq("id", postId);
      }
    }
  }

  const hasRefs = refImageUrls.length > 0;
  // Body image = themed scene + the real bottles (refs). Cover = pure mood scene
  // (no product refs) with the title composited on afterwards.
  const heroPrompt = buildBlogHeroPrompt(title, cluster, { scene: bodyScene, hasRefs });
  const thumbPrompt = buildBlogThumbnailPrompt(title, cluster, { scene: thumbnailScene });

  // Generate body hero + listing cover in parallel (gpt-image-2, b64 → Storage).
  // If we have catalog product images, use the /edits endpoint so real bottles appear.
  // The hero stays a clean photo; the cover gets the title + logo composited on
  // before upload via the transform hook (lib/blog-cover).
  const coverTransform = (buf: Buffer) => composeBlogCover(buf, title);
  const [heroResult, thumbResult] = await Promise.all([
    hasRefs
      ? generateBlogHeroImageWithRefs(heroPrompt, heroKey, refImageUrls)
      : generateBlogHeroImage(heroPrompt, heroKey),
    generateBlogHeroImage(thumbPrompt, coverKey, { transform: coverTransform }),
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

  return NextResponse.json({ ok: true, hero_url: heroUrl, thumbnail_url: thumbnailUrl, warnings: rer.warnings });
}
