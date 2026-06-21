/**
 * POST /api/blog/[id]/regenerate — rewrite an existing DRAFT from an edited brief.
 *
 * The „Регенерирай" action in the edit modal: takes the changed config (topic,
 * keyword, type, cluster, product types), re-writes the article IN PLACE (same
 * id/slug) and clears the cover. The client then chains /api/blog/[id]/image to
 * repaint the cover/hero. Published posts are refused (their URL is live).
 *
 * Costs the same as a fresh generation — gated on credits before the Claude call.
 */
import { NextResponse } from "next/server";
import { regenerateBlogPost } from "@/lib/blog-generate";
import { POST_TYPES, type BlogBrief, type PostType } from "@/lib/blog-standard";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { canAfford, insufficientCredits, recordUsage } from "@/lib/credits";
import { costOf } from "@/lib/credits/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Body = {
  topic?: string;
  keyword?: string;
  type?: string;
  types_filter?: string[];
  cluster?: string;
};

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

  const topic = (body.topic ?? "").trim();
  const keyword = (body.keyword ?? "").trim();
  if (!topic || !keyword) {
    return NextResponse.json({ error: "topic и keyword са задължителни" }, { status: 400 });
  }
  if (topic.length > 200 || keyword.length > 100) {
    return NextResponse.json({ error: "topic/keyword твърде дълги" }, { status: 400 });
  }
  const type = (body.type ?? "guide") as PostType;
  if (!(type in POST_TYPES)) {
    return NextResponse.json(
      { error: `type трябва да е едно от: ${Object.keys(POST_TYPES).join(", ")}` },
      { status: 400 },
    );
  }

  const brief: BlogBrief = {
    topic,
    keyword,
    type,
    typesFilter: Array.isArray(body.types_filter)
      ? body.types_filter.map(String).filter(Boolean)
      : undefined,
    cluster: body.cluster ? String(body.cluster).slice(0, 80) : undefined,
    author: "DrinkBring",
  };

  // Same price as a fresh article — block before spending a Claude call we can't pay for.
  const charge = costOf("blog.generate");
  const gate = await canAfford(charge.credits);
  if (!gate.ok) return insufficientCredits(gate);

  const result = await regenerateBlogPost(postId, brief);
  if (result.ok) {
    await logActivity({
      action: "blog.generate",
      entityType: "blog_post",
      entityId: postId,
      entityLabel: result.title ?? topic,
      url: result.slug ? `https://drinkbring.com/article/${result.slug}` : null,
      status: "generated",
      metadata: { keyword: brief.keyword, type: brief.type, words: result.wordCount, regenerated: true },
    });
    await recordUsage({
      action: "blog.generate",
      credits: charge.credits,
      rawUsd: charge.rawUsd,
      rawEur: charge.rawEur,
      entityType: "blog_post",
      entityId: postId,
      entityLabel: result.title ?? topic,
      metadata: { keyword: brief.keyword, type: brief.type, words: result.wordCount, regenerated: true },
    });
  } else if (result.error?.includes("публикувана")) {
    return NextResponse.json(result, { status: 409 });
  }
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
