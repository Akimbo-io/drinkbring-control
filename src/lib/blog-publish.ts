/**
 * Shared blog-publish core.
 *
 * Used by BOTH the interactive route (POST /api/blog/[id]/publish — auth +
 * confirmed gate) AND the autonomous engine (lib/blog-autonomous, system-driven).
 * Keeping it in one place means the unattended loop publishes through the exact
 * same gates and side-effects as a human click.
 *
 * Gates, in order:
 *   1. Post must exist, have body content, and no unfilled [ДАННИ:] placeholder.
 *   2. Already-published posts (cloudcart_post_id set) are rejected — 409.
 *      Changing a live article goes through updatePublishedBlogPost below.
 *   3. Master switch live mode (app_settings.live_mode, db/042) must be ON for a
 *      live POST; otherwise (or with dryRun) it returns the plan it WOULD send
 *      and writes nothing to CloudCart. This is what keeps autonomous mode a
 *      SIMULATION until an owner flips the dashboard to live from Настройки.
 *   4. Live only: the text gate (prepareForShop) — deterministic polish („ – “
 *      dashes, no stray <strong>) + the Bulgarian AI proofread. If the proofread
 *      can't run, NOTHING is sent (fail-closed). Its fixes are saved to the row
 *      first, so the panel always shows exactly what went live.
 *
 * On a live publish it pushes to CloudCart, PATCHes the cover thumbnail
 * (fail-soft), marks the row published, and logs a blog.publish activity event
 * (mode "на живо"; metadata.autonomous flags the unattended path).
 */
import { createBlogPost, updateBlogPost } from "@/lib/cloudcart";
import { ClaudeAccountError } from "@/lib/anthropic";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { logActivity } from "@/lib/activity-log";
import { isLiveMode } from "@/lib/app-settings";
import { hasPlaceholder } from "@/lib/blog";
import { wordCount } from "@/lib/blog-generate";
import { cleanBlogDoc } from "@/lib/blog-text";
import {
  applyCorrections,
  applyCorrectionsToDoc,
  articleFingerprint,
  findCorrections,
  polishArticle,
  proofreadModel,
  type ArticleText,
  type Correction,
} from "@/lib/blog-proofread";

export type PublishPlan = {
  post_id: number;
  blog_id: number;
  author_id: number;
  url_handle: string;
  title: string;
  active: "yes" | "no";
  content_bytes: number;
  open_warnings: number;
};

export type PublishResult =
  | { ok: true; dry_run: true; reason: string; plan: PublishPlan; status: 200 }
  | {
      ok: true;
      dry_run: false;
      cloudcart_post_id: number;
      plan: PublishPlan;
      /** Spelling fixes the proofread applied before sending (empty = clean). */
      proofread_fixes: Correction[];
      status: 200;
    }
  | {
      ok: false;
      error: string;
      status: number;
      plan?: PublishPlan;
      published_but_not_marked?: boolean;
      cloudcart_post_id?: number;
    };

export type PublishOpts = {
  /** Force a dry run even when live publishing is enabled. */
  dryRun?: boolean;
  /** Land the article ACTIVE (visible) in the shop. Default off = inactive. */
  activate?: boolean;
  /** The unattended loop ran this — recorded in the activity metadata. */
  autonomous?: boolean;
};

type PostRow = {
  id: number;
  slug: string;
  title: string;
  meta_title: string | null;
  meta_description: string | null;
  body_html: string;
  status: string;
  warnings: string[];
  cloudcart_post_id: number | null;
  cover_image_url: string | null;
  doc: Record<string, unknown> | null;
};

const POST_COLUMNS =
  "id, slug, title, meta_title, meta_description, body_html, status, warnings, cloudcart_post_id, cover_image_url, doc";

type Sb = NonNullable<ReturnType<typeof getSupabaseAdminClient>>;

type ShopReady =
  | { ok: true; article: ArticleText; fixes: Correction[] }
  | { ok: false; error: string; status: number };

/**
 * The text gate every shop-bound article passes (first publish AND update):
 *   1. deterministic polish of title/SEO/body (blog-text.ts);
 *   2. Bulgarian AI proofread (blog-proofread.ts), skipped only when the doc
 *      carries a proofread fingerprint of exactly this text (no double spend
 *      on a retry after a CloudCart error);
 *   3. the result is saved to the row BEFORE CloudCart is called.
 * Fail-closed: no proofread, no publish.
 */
async function prepareForShop(sb: Sb, post: PostRow): Promise<ShopReady> {
  const polished = polishArticle({
    title: post.title,
    meta_title: post.meta_title,
    meta_description: post.meta_description,
    body_html: post.body_html,
  });
  const marker = (post.doc?.proofread ?? null) as { fingerprint?: string } | null;
  if (marker?.fingerprint && marker.fingerprint === articleFingerprint(polished)) {
    return { ok: true, article: polished, fixes: [] };
  }

  let fixes: Correction[];
  try {
    fixes = await findCorrections(polished);
  } catch (e) {
    console.error("blog proofread failed:", (e as Error).message);
    // An empty or rejected Claude account will not fix itself: say so instead
    // of „опитай пак след малко“, which only makes people press it again.
    const account = e instanceof ClaudeAccountError ? ` ${e.message}` : " Опитай пак след малко.";
    return {
      ok: false,
      error: `Правописната проверка не мина, затова статията НЕ е изпратена към магазина.${account}`,
      status: 502,
    };
  }
  const { article, applied } = applyCorrections(polished, fixes);

  // Keep the generator doc in step (a later re-render must not undo fixes) and
  // stamp it so an unchanged article is not proofread (and paid for) twice.
  // Only docs with real structure are touched: rerenderPost renders from them.
  const update: Record<string, unknown> = {
    title: article.title,
    meta_title: article.meta_title,
    meta_description: article.meta_description,
    body_html: article.body_html,
    word_count: wordCount(article.body_html),
  };
  if (post.doc && Array.isArray(post.doc.blocks)) {
    update.doc = {
      ...applyCorrectionsToDoc(cleanBlogDoc(post.doc as { title: string }), applied),
      proofread: {
        fingerprint: articleFingerprint(article),
        at: new Date().toISOString(),
        model: proofreadModel(),
        fixes: applied.length,
      },
    };
  }
  const { error } = await sb.from("blog_posts").update(update as never).eq("id", post.id);
  if (error) {
    return { ok: false, error: `проверената версия не се запази: ${error.message}`, status: 500 };
  }
  return { ok: true, article, fixes: applied };
}

export async function publishBlogPost(
  postId: number,
  opts: PublishOpts = {},
): Promise<PublishResult> {
  const sb = getSupabaseAdminClient();
  if (!sb) {
    return { ok: false, error: "needs SUPABASE_SERVICE_ROLE_KEY configured", status: 503 };
  }

  const { data, error } = await sb
    .from("blog_posts")
    .select(POST_COLUMNS)
    .eq("id", postId)
    .maybeSingle();
  if (error || !data) {
    return { ok: false, error: error?.message ?? "статията не е намерена", status: 404 };
  }
  const post = data as PostRow;

  if (post.cloudcart_post_id) {
    return {
      ok: false,
      error: `вече публикувана в CloudCart (post ${post.cloudcart_post_id})`,
      status: 409,
    };
  }
  if (!post.body_html?.trim()) {
    return { ok: false, error: "статията няма съдържание", status: 422 };
  }
  // The same gate the UI shows, enforced on the CURRENT stored body: a draft
  // with an unfilled [ДАННИ: …] placeholder never reaches the shop (or a dry run).
  if (hasPlaceholder(post.body_html)) {
    return {
      ok: false,
      error:
        "Статията съдържа непопълнено поле [ДАННИ]. Попълни го от редактора преди публикуване.",
      status: 422,
    };
  }

  const blogId = Number(process.env.CLOUDCART_BLOG_ID ?? "1"); // 1 = „Новини“
  const authorId = Number(process.env.CLOUDCART_BLOG_AUTHOR_ID ?? "4"); // 4 = Valentin
  const activate = opts.activate === true;

  const attrs = {
    blog_id: blogId,
    author_id: authorId,
    name: post.title,
    seo_title: post.meta_title ?? post.title,
    seo_description: post.meta_description ?? "",
    url_handle: post.slug,
    content: post.body_html,
    active: (activate ? "yes" : "no") as "yes" | "no",
  };

  const plan: PublishPlan = {
    post_id: post.id,
    blog_id: blogId,
    author_id: authorId,
    url_handle: post.slug,
    title: post.title,
    active: attrs.active,
    content_bytes: post.body_html.length,
    open_warnings: post.warnings?.length ?? 0,
  };

  const liveEnabled = await isLiveMode();
  if (opts.dryRun === true || !liveEnabled) {
    return {
      ok: true,
      dry_run: true,
      reason:
        opts.dryRun === true
          ? "requested"
          : "тренировъчен режим (live_mode off)",
      plan,
      status: 200,
    };
  }

  const ready = await prepareForShop(sb, post);
  if (!ready.ok) return { ok: false, error: ready.error, status: ready.status, plan };
  attrs.name = ready.article.title;
  attrs.seo_title = ready.article.meta_title ?? ready.article.title;
  attrs.seo_description = ready.article.meta_description ?? "";
  attrs.content = ready.article.body_html;
  plan.title = ready.article.title;
  plan.content_bytes = ready.article.body_html.length;

  let ccPostId: number | null = null;
  try {
    const res = await createBlogPost(attrs);
    if (res.status >= 300 || !res.postId) {
      return { ok: false, error: `CloudCart отговори ${res.status}`, status: 502, plan };
    }
    ccPostId = res.postId;
  } catch (e) {
    return { ok: false, error: (e as Error).message, status: 502, plan };
  }

  // Push the hero image as the post thumbnail. CloudCart accepts image_url on
  // PATCH: it downloads, stores to S3, sets the listing thumbnail. Fail-soft —
  // a missing thumbnail is cosmetic, not a publish failure.
  if (post.cover_image_url && ccPostId) {
    try {
      const ccEnv = {
        base: process.env.CLOUDCART_BASE_URL ?? "https://drinkbring.com/api/v2",
        key: process.env.CLOUDCART_API_KEY ?? "",
      };
      await fetch(`${ccEnv.base}/posts/${ccPostId}`, {
        method: "PATCH",
        headers: {
          "X-CloudCart-ApiKey": ccEnv.key,
          "Content-Type": "application/vnd.api+json",
        },
        body: JSON.stringify({
          data: {
            type: "posts",
            id: String(ccPostId),
            attributes: { image_url: post.cover_image_url },
          },
        }),
      });
    } catch {
      // non-fatal — thumbnail can be added manually in CloudCart admin
    }
  }

  const { error: updErr } = await sb
    .from("blog_posts")
    .update({
      status: "published",
      cloudcart_post_id: ccPostId,
      published_at: new Date().toISOString(),
    } as never)
    .eq("id", post.id);
  if (updErr) {
    // The article IS in CloudCart but our row didn't update — surface loudly so
    // nobody re-publishes a duplicate.
    console.error("blog publish ok but row update failed:", updErr.message);
    return {
      ok: false,
      published_but_not_marked: true,
      cloudcart_post_id: ccPostId,
      error: `Статията е в CloudCart (post ${ccPostId}), но статусът тук не се обнови: ${updErr.message}. НЕ публикувай повторно.`,
      status: 500,
    };
  }

  await logActivity({
    action: "blog.publish",
    entityType: "blog_post",
    entityId: post.id,
    entityLabel: post.title,
    url: `https://drinkbring.com/article/${post.slug}`,
    mode: "на живо",
    status: "published",
    metadata: {
      cloudcart_post_id: ccPostId,
      autonomous: opts.autonomous === true,
      proofread_fixes: ready.fixes.length,
    },
  });

  return {
    ok: true,
    dry_run: false,
    cloudcart_post_id: ccPostId,
    plan,
    proofread_fixes: ready.fixes,
    status: 200,
  };
}

// ---------------------------------------------------------------------------
// Update an article that is already live
// ---------------------------------------------------------------------------

export type UpdatePlan = {
  post_id: number;
  cloudcart_post_id: number;
  title: string;
  content_bytes: number;
};

export type UpdateResult =
  | { ok: true; dry_run: true; reason: string; plan: UpdatePlan; status: 200 }
  | { ok: true; dry_run: false; plan: UpdatePlan; proofread_fixes: Correction[]; status: 200 }
  | { ok: false; error: string; status: number; plan?: UpdatePlan };

/**
 * Push the CURRENT stored version of a published article (edited in the
 * dashboard: SEO fields, AI rewrite, [ДАННИ] fills) to the live CloudCart post.
 * Same gates as a first publish (body/placeholder checks, live mode, the text
 * gate: polish + proofread), then a PATCH of name/SEO/content. The URL handle
 * and the active flag are never changed here.
 */
export async function updatePublishedBlogPost(
  postId: number,
  opts: { dryRun?: boolean } = {},
): Promise<UpdateResult> {
  const sb = getSupabaseAdminClient();
  if (!sb) {
    return { ok: false, error: "needs SUPABASE_SERVICE_ROLE_KEY configured", status: 503 };
  }
  const { data, error } = await sb.from("blog_posts").select(POST_COLUMNS).eq("id", postId).maybeSingle();
  if (error || !data) {
    return { ok: false, error: error?.message ?? "статията не е намерена", status: 404 };
  }
  const post = data as PostRow;
  if (!post.cloudcart_post_id) {
    return {
      ok: false,
      error: "Статията още не е публикувана в магазина. Използвай „Публикувай“.",
      status: 409,
    };
  }
  if (!post.body_html?.trim()) {
    return { ok: false, error: "статията няма съдържание", status: 422 };
  }
  if (post.body_html.includes("[ДАННИ:")) {
    return {
      ok: false,
      error: "Статията съдържа непопълнено поле [ДАННИ]. Попълни го преди да обновиш сайта.",
      status: 422,
    };
  }

  const plan: UpdatePlan = {
    post_id: post.id,
    cloudcart_post_id: post.cloudcart_post_id,
    title: post.title,
    content_bytes: post.body_html.length,
  };
  if (opts.dryRun === true || !(await isLiveMode())) {
    return {
      ok: true,
      dry_run: true,
      reason: opts.dryRun === true ? "requested" : "тренировъчен режим (live_mode off)",
      plan,
      status: 200,
    };
  }

  const ready = await prepareForShop(sb, post);
  if (!ready.ok) return { ok: false, error: ready.error, status: ready.status, plan };
  plan.title = ready.article.title;
  plan.content_bytes = ready.article.body_html.length;

  try {
    const res = await updateBlogPost(post.cloudcart_post_id, {
      name: ready.article.title,
      seo_title: ready.article.meta_title ?? ready.article.title,
      seo_description: ready.article.meta_description ?? "",
      content: ready.article.body_html,
    });
    if (res.status >= 300) {
      return {
        ok: false,
        error: `CloudCart отговори ${res.status}: промените са запазени в панела, но не са на сайта. Опитай пак по-късно.`,
        status: 502,
        plan,
      };
    }
  } catch (e) {
    return { ok: false, error: (e as Error).message, status: 502, plan };
  }

  await logActivity({
    action: "blog.update",
    entityType: "blog_post",
    entityId: post.id,
    entityLabel: ready.article.title,
    url: `https://drinkbring.com/article/${post.slug}`,
    mode: "на живо",
    status: "updated",
    summary: "Публикуваната статия е обновена на сайта",
    metadata: { cloudcart_post_id: post.cloudcart_post_id, proofread_fixes: ready.fixes.length },
  });

  return { ok: true, dry_run: false, plan, proofread_fixes: ready.fixes, status: 200 };
}

// ---------------------------------------------------------------------------
// Sync an already-published post's edits into the shop
// ---------------------------------------------------------------------------

export type SyncResult =
  | { ok: true; synced: true; cloudcart_post_id: number }
  | { ok: true; synced: false; reason: string }
  | { ok: false; error: string; status: number };

/**
 * Push the CURRENT stored title / SEO / body of a published post into its
 * CloudCart article. Called after any edit of a published row (inline save,
 * „Пренапиши с AI", „Провери правописа"). Same master switch as publish: with
 * live mode off it reports `synced: false` and writes nothing. The article's
 * address (url_handle) is never sent — a live URL must not move.
 *
 * Fail-soft for the caller: the dashboard row is already updated; a failed
 * sync is reported (and logged) so the operator can retry, never thrown.
 */
export async function syncPublishedPost(
  postId: number,
  opts: { reason?: string } = {},
): Promise<SyncResult> {
  const sb = getSupabaseAdminClient();
  if (!sb) return { ok: false, error: "needs SUPABASE_SERVICE_ROLE_KEY configured", status: 503 };

  const { data, error } = await sb
    .from("blog_posts")
    .select("id, title, meta_title, meta_description, body_html, status, cloudcart_post_id")
    .eq("id", postId)
    .maybeSingle();
  if (error || !data) {
    return { ok: false, error: error?.message ?? "статията не е намерена", status: 404 };
  }
  const post = data as Pick<
    PostRow,
    "id" | "title" | "meta_title" | "meta_description" | "body_html" | "status" | "cloudcart_post_id"
  >;
  if (post.status !== "published" || !post.cloudcart_post_id) {
    return { ok: true, synced: false, reason: "не е публикувана" };
  }
  if (!(await isLiveMode())) {
    return { ok: true, synced: false, reason: "тренировъчен режим (live_mode off)" };
  }
  if (hasPlaceholder(post.body_html)) {
    return { ok: false, error: "Статията съдържа непопълнено поле [ДАННИ] — не се изпраща в магазина.", status: 422 };
  }

  try {
    const res = await updateBlogPost(post.cloudcart_post_id, {
      name: post.title,
      seo_title: post.meta_title ?? post.title,
      seo_description: post.meta_description ?? "",
      content: post.body_html,
    });
    if (res.status >= 300) {
      const detail =
        (res.body as { errors?: Array<{ detail?: string; title?: string }> })?.errors?.[0]?.detail ??
        (res.body as { errors?: Array<{ detail?: string; title?: string }> })?.errors?.[0]?.title ??
        "";
      return { ok: false, error: `CloudCart отговори ${res.status}${detail ? `: ${detail}` : ""}`, status: 502 };
    }
  } catch (e) {
    return { ok: false, error: (e as Error).message, status: 502 };
  }

  await logActivity({
    action: "blog.update",
    entityType: "blog_post",
    entityId: post.id,
    entityLabel: post.title,
    mode: "на живо",
    status: "updated",
    summary: opts.reason ? `Обновена в магазина: ${opts.reason}` : "Обновена в магазина",
    metadata: { cloudcart_post_id: post.cloudcart_post_id, bytes: post.body_html.length },
  });
  return { ok: true, synced: true, cloudcart_post_id: post.cloudcart_post_id };
}
