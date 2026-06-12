/**
 * PATCH  /api/blog/[id] — review-workflow status flips (draft ⇄ in_review).
 * DELETE /api/blog/[id] — discard a draft (published posts are kept).
 */
import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getAuthUser, unauthorized } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FLIPPABLE = ["draft", "in_review"] as const;

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getAuthUser())) return unauthorized();
  const { id } = await ctx.params;
  const postId = Number(id);
  if (!Number.isFinite(postId)) {
    return NextResponse.json({ error: "невалидно id" }, { status: 400 });
  }
  let body: { status?: string };
  try {
    body = (await req.json()) as { status?: string };
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const status = body.status as (typeof FLIPPABLE)[number];
  if (!FLIPPABLE.includes(status)) {
    return NextResponse.json(
      { error: `status трябва да е: ${FLIPPABLE.join(" | ")} (published става само през publish)` },
      { status: 400 },
    );
  }

  const sb = getSupabaseAdminClient();
  if (!sb) {
    return NextResponse.json({ error: "needs SUPABASE_SERVICE_ROLE_KEY configured" }, { status: 503 });
  }
  const { data, error } = await sb
    .from("blog_posts")
    .update({ status } as never)
    .eq("id", postId)
    .neq("status", "published") // published rows are immutable here
    .select("id, status")
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) {
    return NextResponse.json(
      { error: "статията не е намерена или е вече публикувана" },
      { status: 409 },
    );
  }
  return NextResponse.json({ ok: true, post: data });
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
  return NextResponse.json({ ok: true, deleted: postId });
}
