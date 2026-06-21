/**
 * POST /api/blog/generate — create a DRAFT blog article.
 *
 * Drafts are harmless: nothing reaches CloudCart until the operator goes
 * through /api/blog/[id]/publish (which has its own approval gate). The
 * pipeline takes 1–3 minutes — Claude writes 1,200–2,800 Bulgarian words.
 */
import { NextResponse } from "next/server";
import { generateBlogPost } from "@/lib/blog-generate";
import { POST_TYPES, type BlogBrief, type PostType } from "@/lib/blog-standard";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Body = {
  topic?: string;
  keyword?: string;
  type?: string;
  types_filter?: string[];
  cluster?: string;
  author?: string;
  month?: number;
};

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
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
  let month: number | undefined;
  if (body.month != null) {
    month = Number(body.month);
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      return NextResponse.json({ error: "month трябва да е 1–12" }, { status: 400 });
    }
  }

  const brief: BlogBrief = {
    topic,
    keyword,
    type,
    typesFilter: Array.isArray(body.types_filter)
      ? body.types_filter.map(String).filter(Boolean)
      : undefined,
    cluster: body.cluster ? String(body.cluster).slice(0, 80) : undefined,
    author: body.author ? String(body.author).slice(0, 80) : undefined,
    month,
  };

  const result = await generateBlogPost(brief);
  if (result.ok) {
    await logActivity({
      action: "blog.generate",
      entityType: "blog_post",
      entityId: result.id,
      entityLabel: result.title ?? topic,
      url: result.slug ? `https://drinkbring.com/article/${result.slug}` : null,
      status: "generated",
      metadata: { keyword, type, words: result.wordCount, products: result.productsUsed },
    });
  }
  return NextResponse.json(result, { status: result.ok ? 201 : 500 });
}
