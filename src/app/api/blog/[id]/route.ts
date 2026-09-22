/**
 * PATCH  /api/blog/[id] — review-workflow status flips (draft ⇄ in_review)
 *                         + inline-editor saves: meta_title, meta_description,
 *                         category, tags, body_html (sanitised server-side,
 *                         word_count recomputed, [ДАННИ:] warning reconciled).
 *                         Field edits are allowed on PUBLISHED rows too and are
 *                         synced into the shop (status flips are not).
 * DELETE /api/blog/[id] — discard a draft (published posts are kept).
 */
import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { MAX_BLOG_BODY_LENGTH, hasPlaceholder, sanitizeBlogHtml } from "@/lib/blog";
import { wordCount } from "@/lib/blog-generate";
import { syncPublishedPost } from "@/lib/blog-publish";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FLIPPABLE = ["draft", "in_review"] as const;

// Must match the string renderArticle (blog-generate.ts) pushes into warnings
// when a draft still contains a placeholder — we filter by the token instead
// of the full sentence so older rows reconcile too.
const PLACEHOLDER_WARNING =
  "остана [ДАННИ: …] placeholder — попълни с реално число преди публикуване";

type PatchBody = {
  status?: string;
  meta_title?: string | null;
  meta_description?: string | null;
  category?: string | null;
  tags?: unknown;
  body_html?: string;
};

/** Trim an optional text field; empty → null. Returns `false` on bad type/size. */
function textField(v: string | null | undefined, max: number): string | null | false {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string" || v.length > max) return false;
  return v.trim() || null;
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getAuthUser())) return unauthorized();
  const { id } = await ctx.params;
  const postId = Number(id);
  if (!Number.isFinite(postId)) {
    return NextResponse.json({ error: "невалидно id" }, { status: 400 });
  }
  let body: PatchBody;
  try {
    body = (await req.json()) as PatchBody;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const update: Record<string, unknown> = {};

  if (body.status !== undefined) {
    const status = body.status as (typeof FLIPPABLE)[number];
    if (!FLIPPABLE.includes(status)) {
      return NextResponse.json(
        { error: `status трябва да е: ${FLIPPABLE.join(" | ")} (published става само през publish)` },
        { status: 400 },
      );
    }
    update.status = status;
  }

  if (body.meta_title !== undefined) {
    const v = textField(body.meta_title, 300);
    if (v === false) {
      return NextResponse.json({ error: "SEO заглавието е прекалено дълго." }, { status: 422 });
    }
    update.meta_title = v;
  }

  if (body.meta_description !== undefined) {
    const v = textField(body.meta_description, 600);
    if (v === false) {
      return NextResponse.json({ error: "SEO описанието е прекалено дълго." }, { status: 422 });
    }
    update.meta_description = v;
  }

  if (body.category !== undefined) {
    const v = textField(body.category, 120);
    if (v === false) {
      return NextResponse.json({ error: "Категорията е прекалено дълга." }, { status: 422 });
    }
    update.category = v;
  }

  if (body.tags !== undefined) {
    if (!Array.isArray(body.tags)) {
      return NextResponse.json({ error: "Таговете са в невалиден формат." }, { status: 422 });
    }
    const tags = body.tags
      .map((t) => String(t).trim())
      .filter(Boolean);
    if (tags.length > 20 || tags.some((t) => t.length > 80)) {
      return NextResponse.json(
        { error: "Прекалено много или прекалено дълги тагове (до 20, до 80 знака)." },
        { status: 422 },
      );
    }
    update.tags = tags;
  }

  const sb = getSupabaseAdminClient();
  if (!sb) {
    return NextResponse.json({ error: "needs SUPABASE_SERVICE_ROLE_KEY configured" }, { status: 503 });
  }

  if (body.body_html !== undefined) {
    if (typeof body.body_html !== "string" || body.body_html.length > MAX_BLOG_BODY_LENGTH) {
      return NextResponse.json({ error: "Съдържанието е прекалено дълго." }, { status: 413 });
    }
    const clean = sanitizeBlogHtml(body.body_html);
    if (!clean) {
      return NextResponse.json({ error: "Статията не може да остане без съдържание." }, { status: 422 });
    }
    update.body_html = clean;
    update.word_count = wordCount(clean);

    // Reconcile the [ДАННИ:] review warning with the NEW body: filled the
    // last placeholder → the warning goes; pasted a new one → it comes back.
    const { data: existing, error: exErr } = await sb
      .from("blog_posts")
      .select("id, warnings")
      .eq("id", postId)
      .maybeSingle();
    if (exErr) return NextResponse.json({ error: exErr.message }, { status: 500 });
    if (!existing) {
      return NextResponse.json({ error: "статията не е намерена" }, { status: 404 });
    }
    const warnings = (((existing as { warnings: string[] | null }).warnings ?? []) as string[])
      .filter((w) => !w.includes("[ДАННИ:"));
    if (hasPlaceholder(clean)) warnings.push(PLACEHOLDER_WARNING);
    update.warnings = warnings;
  }

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: "Няма какво да се запази." }, { status: 400 });
  }

  // Status flips stay a draft-side thing; text/SEO edits may land on a
  // published row (they are synced into the shop below).
  let query = sb.from("blog_posts").update(update as never).eq("id", postId);
  if (body.status !== undefined) query = query.neq("status", "published");
  const { data, error } = await query
    .select("id, status, meta_title, meta_description, category, tags, body_html, warnings, word_count")
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) {
    return NextResponse.json(
      { error: "статията не е намерена или вече е публикувана" },
      { status: 409 },
    );
  }

  // A published article's edits go to the shop right away (live mode gated).
  let sync: Awaited<ReturnType<typeof syncPublishedPost>> | null = null;
  if ((data as { status: string }).status === "published") {
    sync = await syncPublishedPost(postId, { reason: "редакция от таблото" });
  }

  // Log the review-workflow transitions (draft ⇄ in_review). Field-only edits
  // (text/SEO) stay unlogged to keep the Дневник signal-rich.
  if (body.status !== undefined) {
    await logActivity({
      action: "blog.review",
      entityType: "blog_post",
      entityId: postId,
      entityLabel: `Статия №${postId}`,
      summary: body.status === "in_review" ? "Изпратена за преглед" : "Върната в чернова",
      status: "updated",
    });
  }
  return NextResponse.json({ ok: true, post: data, sync });
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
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
  const { data, error } = await sb
    .from("blog_posts")
    .delete()
    .eq("id", postId)
    .neq("status", "published") // never delete what's live on the shop
    .select("id")
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) {
    return NextResponse.json(
      { error: "статията не е намерена или е публикувана (не се трие)" },
      { status: 409 },
    );
  }

  await logActivity({
    action: "blog.delete",
    entityType: "blog_post",
    entityId: postId,
    entityLabel: `Статия №${postId}`,
    status: "deleted",
  });
  return NextResponse.json({ ok: true, deleted: postId });
}
