/**
 * POST /api/blog/[id]/publish — the approval gate of the blog agent.
 *
 * Pushes ONE reviewed article to CloudCart (Marketing → Blog → Articles).
 * Gated like every other outbound write in this dashboard:
 *
 *   1. Auth required.
 *   2. `confirmed: true` required.
 *   3. Master env switch BLOG_PUBLISH_ENABLED must be "true" for a live POST;
 *      otherwise (or with dry_run:true) it reports exactly what WOULD be sent.
 *   4. Already-published posts (cloudcart_post_id set) are rejected — 409.
 *
 * The article lands INACTIVE in CloudCart by default (a human activates it in
 * the shop admin after a final look). Pass activate:true to go straight live.
 * Никога не auto-publish — човек преглежда и решава.
 */
import { NextResponse } from "next/server";
import { createBlogPost } from "@/lib/cloudcart";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Body = { confirmed?: boolean; dry_run?: boolean; activate?: boolean };

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getAuthUser())) return unauthorized();
  const { id } = await ctx.params;
  const postId = Number(id);
  if (!Number.isFinite(postId)) {
    return NextResponse.json({ error: "невалидно id" }, { status: 400 });
  }
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  if (body.confirmed !== true) {
    return NextResponse.json(
      { error: "confirmed:true required", hint: "this prevents accidental publishes" },
      { status: 400 },
    );
  }

  const sb = getSupabaseAdminClient();
  if (!sb) {
    return NextResponse.json({ error: "needs SUPABASE_SERVICE_ROLE_KEY configured" }, { status: 503 });
  }
  const { data, error } = await sb
    .from("blog_posts")
    .select(
      "id, slug, title, meta_title, meta_description, body_html, status, warnings, cloudcart_post_id, cover_image_url",
    )
    .eq("id", postId)
    .maybeSingle();
  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? "статията не е намерена" }, { status: 404 });
  }
  const post = data as {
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
  };

  if (post.cloudcart_post_id) {
    return NextResponse.json(
      { error: `вече публикувана в CloudCart (post ${post.cloudcart_post_id})` },
      { status: 409 },
    );
  }
  if (!post.body_html?.trim()) {
    return NextResponse.json({ error: "статията няма съдържание" }, { status: 422 });
  }
  // Same gate the UI shows, enforced on the CURRENT stored body: a draft with
  // an unfilled [ДАННИ: …] placeholder never reaches the shop (or a dry run).
  if (post.body_html.includes("[ДАННИ:")) {
    return NextResponse.json(
      { error: "Статията съдържа непопълнено поле [ДАННИ]. Попълни го от редактора преди публикуване." },
      { status: 422 },
    );
  }

  const blogId = Number(process.env.CLOUDCART_BLOG_ID ?? "1"); // 1 = „Новини“
  const authorId = Number(process.env.CLOUDCART_BLOG_AUTHOR_ID ?? "4"); // 4 = Valentin
  const activate = body.activate === true;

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

  const plan = {
    post_id: post.id,
    blog_id: blogId,
    author_id: authorId,
    url_handle: post.slug,
    title: post.title,
    active: attrs.active,
    content_bytes: post.body_html.length,
    open_warnings: post.warnings?.length ?? 0,
  };

  const liveEnabled = process.env.BLOG_PUBLISH_ENABLED === "true";
  if (body.dry_run === true || !liveEnabled) {
    return NextResponse.json({
      ok: true,
      dry_run: true,
      reason:
        body.dry_run === true
          ? "requested"
          : "publish disabled by env (BLOG_PUBLISH_ENABLED)",
      plan,
    });
  }

  let ccPostId: number | null = null;
  try {
    const res = await createBlogPost(attrs);
    if (res.status >= 300 || !res.postId) {
      return NextResponse.json(
        { ok: false, error: `CloudCart отговори ${res.status}`, body: res.body, plan },
        { status: 502 },
      );
    }
    ccPostId = res.postId;
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message, plan }, { status: 502 });
  }

  // Push the hero image as the post thumbnail. CloudCart accepts image_url on
  // PATCH: it downloads, stores to S3, and sets the listing thumbnail.
  // Fail-soft — a missing thumbnail is cosmetic, not a publish failure.
  if (post.cover_image_url && ccPostId) {
    try {
      const ccEnv = { base: process.env.CLOUDCART_BASE_URL ?? "https://drinkbring.com/api/v2", key: process.env.CLOUDCART_API_KEY ?? "" };
      await fetch(`${ccEnv.base}/posts/${ccPostId}`, {
        method: "PATCH",
        headers: { "X-CloudCart-ApiKey": ccEnv.key, "Content-Type": "application/vnd.api+json" },
        body: JSON.stringify({ data: { type: "posts", id: String(ccPostId), attributes: { image_url: post.cover_image_url } } }),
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
    // The article IS in CloudCart but our row didn't update — surface loudly
    // so nobody re-publishes a duplicate.
    console.error("blog publish ok but row update failed:", updErr.message);
    return NextResponse.json(
      {
        ok: false,
        published_but_not_marked: true,
        cloudcart_post_id: ccPostId,
        error: `Статията е в CloudCart (post ${ccPostId}), но статусът тук не се обнови: ${updErr.message}. НЕ публикувай повторно.`,
      },
      { status: 500 },
    );
  }

  await logActivity({
    action: "blog.publish",
    entityType: "blog_post",
    entityId: post.id,
    entityLabel: post.title,
    url: `https://drinkbring.com/article/${post.slug}`,
    mode: "на живо",
    status: "published",
    metadata: { cloudcart_post_id: ccPostId },
  });

  return NextResponse.json({ ok: true, dry_run: false, cloudcart_post_id: ccPostId, plan });
}
