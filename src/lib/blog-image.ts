/**
 * Blog cover + hero generation — the shared image step.
 *
 * Generates TWO images in parallel:
 *   1. heroUrl      — in-article body image (bright, editorial, clean photo)
 *   2. thumbnailUrl — listing cover: a clean plate with the title (Cormorant
 *                     Garamond) + the DrinkBring logo composited on (lib/blog-cover)
 *
 * Provider (src/lib/image-ai-provider.ts, area "blog"):
 *   kie (default) — ASYNC: submitPostImages() fires both kie.ai jobs and returns
 *     a job token at once; pollPostImages() checks them and, when both are done,
 *     stores the images, re-renders the body and stamps cover_image_url. kie's
 *     gpt4o-image queue can take longer than a whole serverless request (seen
 *     on 28 Oct 2026: >226s), so no request ever waits for a render. The blog
 *     screen polls every 5s (blog-image-client.ts); the blog-cover-heal cron
 *     carries the token from one run to the next (blog-autodraft.ts).
 *   openai — gpt-image-2 renders synchronously inside submitPostImages (fast
 *     enough); if OpenAI fails fast (no credit) it submits the kie jobs instead.
 *
 * Both images use real DrinkBring product photos as references so the actual
 * bottles from the article appear; text-only when no catalog matches are found,
 * or (kie) when kie can't fetch the photos (re-submitted once, text-only).
 * Failures come back as plain Bulgarian (image-error.ts), shown as is by the UI.
 * Images are stored under SEO-friendly, slug-based object names. rerenderPost()
 * injects the hero into body_html; cover_image_url stores the cover the publish
 * route later sends to CloudCart as the post image.
 *
 * Callers own auth, the spend gate, activity logging and metering (each
 * attributes the charge to a user or to system).
 */
import {
  generateBlogHeroImage,
  generateBlogHeroImageWithRefs,
  generateImageViaKie,
  rehostImage,
  type ImageGenResult,
  buildBlogHeroPrompt,
  buildBlogThumbnailPrompt,
  extractBlogProducts,
  findCatalogProductImages,
} from "@/lib/social-image";
import { pollKieJob, submitKieJob } from "@/lib/kie";
import { composeBlogCover, composeProductPlate } from "@/lib/blog-cover";
import { slugify } from "@/lib/blog-standard";
import { rerenderPost } from "@/lib/blog-generate";
import { setHeroImage } from "@/lib/blog-manual-edit";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { costOfUsd, UNIT_USD, type Charge } from "@/lib/credits/pricing";
import { imageAiProvider, OPENAI_FAST_FAIL_MS } from "@/lib/image-ai-provider";
import { imageErrorBg } from "@/lib/image-error";
import { decodeBlogJob, encodeBlogJob, type BlogJob } from "@/lib/blog-image-job";

export type PostImagesOk = {
  ok: true;
  title: string;
  heroUrl: string;
  thumbnailUrl: string;
  warnings: string[];
  meta: { imagesOk: number; hasRefs: boolean; refs: number };
  charge: Charge;
};
type Fail = { ok: false; error: string; status: number };
export type PostImagesResult = PostImagesOk | Fail;

/* ── shared preparation ─────────────────────────────────────────────────── */

type PostCtx = {
  postId: number;
  title: string;
  cluster: string | null;
  bodyHtml: string;
  heroKey: string;
  coverKey: string;
};

async function loadPost(postId: number): Promise<PostCtx | Fail> {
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
  // SEO-friendly object names from the post slug (transliterated Cyrillic→Latin).
  const slugRaw = (row as { slug: string | null }).slug;
  const seoSlug = slugRaw && slugRaw.length > 0 ? slugRaw : slugify(title);
  return {
    postId,
    title,
    cluster: (row as { cluster: string | null }).cluster,
    bodyHtml: (row as { body_html: string | null }).body_html ?? "",
    heroKey: `blog/${postId}/${seoSlug}`,
    coverKey: `blog/${postId}/${seoSlug}-cover`,
  };
}

/** Real catalog images as references so the actual bottles appear. */
async function findRefs(ctx: PostCtx): Promise<string[]> {
  const productNames = ctx.bodyHtml ? await extractBlogProducts(ctx.bodyHtml) : [];
  return findCatalogProductImages(productNames, ctx.cluster);
}

function prompts(ctx: PostCtx, hasRefs: boolean) {
  return {
    hero: buildBlogHeroPrompt(ctx.title, ctx.cluster, hasRefs),
    cover: buildBlogThumbnailPrompt(ctx.title, ctx.cluster, hasRefs),
  };
}

/**
 * Put the new hero into the article as it is NOW (read fresh: a kie render can
 * take minutes, and the team may have edited meanwhile). Re-rendering from the
 * generator doc would wipe every hand edit, product swap and filled [ДАННИ:],
 * so the image is swapped in place (lib/blog-manual-edit setHeroImage). Only a
 * body with no recognisable article root falls back to the full re-render.
 */
async function putHeroIntoBody(
  sb: NonNullable<ReturnType<typeof getSupabaseAdminClient>>,
  ctx: PostCtx,
  heroUrl: string,
): Promise<{ ok: boolean; warnings?: string[]; error?: string }> {
  const { data, error } = await sb
    .from("blog_posts")
    .select("body_html, title")
    .eq("id", ctx.postId)
    .maybeSingle();
  if (error || !data) return { ok: false, error: error?.message ?? "статията не е намерена" };
  const row = data as { body_html: string | null; title: string | null };
  const next = setHeroImage(row.body_html ?? "", heroUrl, row.title ?? ctx.title);
  if (next == null) return rerenderPost(ctx.postId, { heroUrl });
  const { error: updErr } = await sb
    .from("blog_posts")
    .update({ body_html: next } as never)
    .eq("id", ctx.postId);
  if (updErr) return { ok: false, error: updErr.message };
  return { ok: true };
}

/**
 * Store the result: inject the hero into the body, stamp cover_image_url, and
 * compute the real charge. `coverOk` false = the cover fell back to the hero.
 * Charge: 1 image if the cover fell back, 2 if both rendered; the ref surcharge
 * only with refs; plus the product extraction whenever the body was scanned.
 * Same credit rates whichever provider rendered (pricing lives in
 * src/lib/credits/ and was deliberately left unchanged when kie became default).
 */
async function finish(
  ctx: PostCtx,
  heroUrl: string,
  thumbnailUrl: string | null,
  hasRefs: boolean,
  refs: number,
): Promise<PostImagesResult> {
  const sb = getSupabaseAdminClient();
  if (!sb) return { ok: false, error: "needs SUPABASE_SERVICE_ROLE_KEY configured", status: 503 };
  const rer = await putHeroIntoBody(sb, ctx, heroUrl);
  if (!rer.ok) {
    return {
      ok: false,
      error: `изображенията са готови, но рендерът се провали: ${rer.error}`,
      status: 500,
    };
  }
  const cover = thumbnailUrl ?? heroUrl; // cover failure is non-fatal
  await sb.from("blog_posts").update({ cover_image_url: cover } as never).eq("id", ctx.postId);

  const imagesOk = 1 + (thumbnailUrl ? 1 : 0);
  const perImage = UNIT_USD.gptImage + (hasRefs ? UNIT_USD.gptImageRefSurcharge : 0);
  const rawUsd = imagesOk * perImage + (ctx.bodyHtml ? UNIT_USD.extract : 0);
  return {
    ok: true,
    title: ctx.title,
    heroUrl,
    thumbnailUrl: cover,
    warnings: rer.warnings ?? [],
    meta: { imagesOk, hasRefs, refs },
    charge: costOfUsd(rawUsd),
  };
}

/* ── synchronous (OpenAI mode, legacy callers) ──────────────────────────── */

/** One image on gpt-image-2 (/edits with refs, else /generations). */
function renderOpenAi(prompt: string, key: string, refs: string[], transform?: (b: Buffer) => Promise<Buffer>) {
  return refs.length
    ? generateBlogHeroImageWithRefs(prompt, key, refs, { transform })
    : generateBlogHeroImage(prompt, key, { transform });
}

/**
 * Generate + store the hero and cover in ONE request. Used for the "openai"
 * provider (gpt-image-2 finishes inside a request) and by legacy callers that
 * POST without a mode. On kie it waits up to ~230s per image, which a busy kie
 * queue can exceed: the screens and crons use submit/poll instead.
 */
export async function generatePostImages(postId: number): Promise<PostImagesResult> {
  const ctx = await loadPost(postId);
  if ("ok" in ctx) return ctx;
  const refs = await findRefs(ctx);
  const hasRefs = refs.length > 0;
  const p = prompts(ctx, hasRefs);
  const coverTransform = (buf: Buffer) => composeBlogCover(buf, ctx.title);
  const provider = imageAiProvider("blog");

  const one = (prompt: string, textOnly: string, key: string, transform?: (b: Buffer) => Promise<Buffer>): Promise<ImageGenResult> =>
    provider === "openai"
      ? renderOpenAi(prompt, key, refs, transform)
      : generateImageViaKie(prompt, key, refs, { size: "3:2", transform, textOnlyPrompt: textOnly });
  const [hero, cover] = await Promise.all([
    one(p.hero, buildBlogHeroPrompt(ctx.title, ctx.cluster, false), ctx.heroKey),
    one(p.cover, buildBlogThumbnailPrompt(ctx.title, ctx.cluster, false), ctx.coverKey, coverTransform),
  ]);
  if ("error" in hero) {
    console.error(`blog ${postId} hero image failed (${provider}): ${hero.error}`);
    return { ok: false, error: imageErrorBg(hero.error), status: 502 };
  }
  if ("error" in cover) console.warn(`blog ${postId} cover failed (${provider}), reusing the hero: ${cover.error}`);
  return finish(ctx, hero.url, "url" in cover ? cover.url : null, hasRefs, refs.length);
}

/* ── async (kie.ai) ─────────────────────────────────────────────────────── */

export type SubmitPostImagesResult =
  | { ok: true; status: "submitted"; job: string }
  | ({ status: "ready" } & PostImagesOk)
  | Fail;

/** Fire both kie jobs (text-only when `textOnly`). Returns the job token. */
async function submitKie(ctx: PostCtx, refs: string[], textOnly: boolean): Promise<{ job: BlogJob } | Fail> {
  const useRefs = textOnly ? [] : refs;
  const p = prompts(ctx, useRefs.length > 0);
  const [h, c] = await Promise.all([
    submitKieJob(p.hero, { size: "3:2", refImageUrls: useRefs }),
    submitKieJob(p.cover, { size: "3:2", refImageUrls: useRefs }),
  ]);
  if ("error" in h) {
    console.error(`blog ${ctx.postId} hero kie submit failed: ${h.error}`);
    return { ok: false, error: imageErrorBg(h.error), status: 502 };
  }
  // A cover that won't even submit falls back to the hero, like a failed render.
  if ("error" in c) console.warn(`blog ${ctx.postId} cover kie submit failed: ${c.error}`);
  return {
    job: {
      p: ctx.postId,
      h: h.taskId,
      c: "taskId" in c ? c.taskId : "",
      r: useRefs.length > 0 ? 1 : 0,
      n: useRefs.length,
      t: Date.now(),
      x: textOnly ? 1 : 0,
    },
  };
}

/**
 * Start the hero + cover for a draft. kie: fires both jobs and returns a token
 * for pollPostImages (no waiting). openai: renders synchronously and returns the
 * finished result; if OpenAI fails fast (no credit) it submits on kie instead.
 */
export async function submitPostImages(postId: number): Promise<SubmitPostImagesResult> {
  const ctx = await loadPost(postId);
  if ("ok" in ctx) return ctx;

  if (imageAiProvider("blog") === "openai") {
    const started = Date.now();
    const r = await generatePostImages(postId);
    if (r.ok) return { ...r, status: "ready" };
    if (Date.now() - started > OPENAI_FAST_FAIL_MS) return r;
    console.warn(`blog ${postId} via gpt-image-2 failed fast (${r.error}); submitting on kie`);
  }

  const refs = await findRefs(ctx);
  const sub = await submitKie(ctx, refs, false);
  if ("ok" in sub) return sub;
  return { ok: true, status: "submitted", job: encodeBlogJob(sub.job) };
}

export type PollPostImagesResult =
  | { ok: true; status: "pending"; job: string }
  | ({ status: "ready" } & PostImagesOk)
  | Fail;

/**
 * Check a submitted job once. Pending while either image is still rendering;
 * when both are done (or the cover failed, which falls back to the hero) the
 * images are stored and the draft updated. If kie couldn't fetch the reference
 * photos, both images are re-submitted ONCE text-only and a new token returned.
 */
export async function pollPostImages(postId: number, token: string): Promise<PollPostImagesResult> {
  const job = decodeBlogJob(token);
  if (!job || job.p !== postId) return { ok: false, error: "невалидна задача за снимки", status: 400 };
  const ctx = await loadPost(postId);
  if ("ok" in ctx) return ctx;

  const [h, c] = await Promise.all([
    pollKieJob(job.h),
    job.c ? pollKieJob(job.c) : Promise.resolve({ error: "cover was not submitted" } as const),
  ]);

  if ("error" in h) {
    if (job.r && !job.x && /fetch/i.test(h.error)) {
      console.warn(`blog ${postId}: kie could not fetch the reference photos (${h.error}); re-submitting text-only`);
      const sub = await submitKie(ctx, [], true);
      if ("ok" in sub) return sub;
      return { ok: true, status: "pending", job: encodeBlogJob({ ...sub.job, t: job.t }) };
    }
    console.error(`blog ${postId} hero kie render failed: ${h.error}`);
    return { ok: false, error: imageErrorBg(h.error), status: 502 };
  }
  if ("pending" in h || "pending" in c) return { ok: true, status: "pending", job: token };
  if ("error" in c) console.warn(`blog ${postId} cover failed, reusing the hero: ${c.error}`);

  // Both done: store durably (kie URLs expire), compositing the cover's title + logo.
  const heroUrl = await rehostImage(h.url, ctx.heroKey);
  const coverUrl =
    "url" in c
      ? await rehostImage(c.url, ctx.coverKey, { transform: (buf) => composeBlogCover(buf, ctx.title) })
      : null;
  const r = await finish(ctx, heroUrl, coverUrl, job.r === 1, job.n);
  return r.ok ? { ...r, status: "ready" } : r;
}

/* ── cover from a product photo („Смени корицата" → a catalog photo) ─────── */

/**
 * Use one of OUR catalog product photos as the article's images: the photo is
 * copied into our storage (shop photo addresses die when the shop replaces a
 * photo), becomes the in-article hero, and gets the title + logo composited on
 * for the listing cover, exactly like an AI plate. No AI call, no charge.
 * Only a URL that is a product image in our catalog is accepted, so the server
 * never fetches an arbitrary address. The body keeps every hand edit (the hero
 * is swapped in place).
 */
export async function setCoverFromProductPhoto(
  postId: number,
  imageUrl: string,
): Promise<{ ok: true; heroUrl: string; coverUrl: string } | Fail> {
  const ctx = await loadPost(postId);
  if ("ok" in ctx) return ctx;
  const sb = getSupabaseAdminClient();
  if (!sb) return { ok: false, error: "needs SUPABASE_SERVICE_ROLE_KEY configured", status: 503 };

  const { data: known } = await sb.from("products").select("id").eq("image", imageUrl).limit(1);
  if (!known || known.length === 0) {
    return { ok: false, error: "Снимката трябва да е на продукт от каталога.", status: 422 };
  }

  // Own file names (rehostImage overwrites a key): trying a product photo must
  // never destroy the paid AI hero/cover files stored under heroKey/coverKey.
  const heroUrl = await rehostImage(imageUrl, `${ctx.heroKey}-photo`, { transform: (buf) => composeProductPlate(buf) });
  if (heroUrl === imageUrl) {
    return {
      ok: false,
      error: "Снимката не можа да се копира (магазинът не я върна). Избери друга или опитай пак.",
      status: 502,
    };
  }
  const coverUrl = await rehostImage(imageUrl, `${ctx.heroKey}-photo-cover`, {
    transform: (buf) => composeBlogCover(buf, ctx.title, { productPhoto: true }),
  });

  const rer = await putHeroIntoBody(sb, ctx, heroUrl);
  if (!rer.ok) return { ok: false, error: rer.error ?? "снимката не влезе в статията", status: 500 };
  await sb
    .from("blog_posts")
    .update({ cover_image_url: coverUrl === imageUrl ? heroUrl : coverUrl } as never)
    .eq("id", postId);
  return { ok: true, heroUrl, coverUrl: coverUrl === imageUrl ? heroUrl : coverUrl };
}
