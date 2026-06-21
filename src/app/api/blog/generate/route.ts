/**
 * POST /api/blog/generate — create a DRAFT blog article.
 *
 * Two ways in:
 *   - { auto: true }  → the server picks the next topic from the 12-week plan
 *                       itself (same picker as the daily auto-draft cron). This
 *                       is what the one-click „Нова статия" button uses.
 *   - { topic, keyword, … } → an explicit brief (kept for programmatic callers).
 *
 * Drafts are harmless: nothing reaches CloudCart until the operator goes
 * through /api/blog/[id]/publish (which has its own approval gate). The
 * pipeline takes 1–3 minutes — Claude writes 1,200–2,800 Bulgarian words.
 */
import { NextResponse } from "next/server";
import { generateBlogPost } from "@/lib/blog-generate";
import { POST_TYPES, type BlogBrief, type PostType } from "@/lib/blog-standard";
import { pickSeedBrief } from "@/lib/blog-autodraft";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { canAfford, insufficientCredits, recordUsage } from "@/lib/credits";
import { costOf } from "@/lib/credits/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Body = {
  auto?: boolean;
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

  // Build the brief: auto-pick from the plan, or validate an explicit one.
  let brief: BlogBrief;
  if (body.auto) {
    const sb = getSupabaseAdminClient();
    if (!sb) {
      return NextResponse.json(
        { error: "needs SUPABASE_SERVICE_ROLE_KEY configured" },
        { status: 503 },
      );
    }
    // Existing posts, newest-first, so the picker can skip covered topics.
    const { data, error } = await sb
      .from("blog_posts")
      .select("keyword, created_at")
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) {
      return NextResponse.json(
        { error: `couldn't read blog_posts: ${error.message}` },
        { status: 500 },
      );
    }
    const pick = pickSeedBrief(
      (data ?? []) as Array<{ keyword: string | null; created_at: string }>,
    );
    if (!pick) {
      return NextResponse.json({ error: "SEED_CALENDAR е празен" }, { status: 500 });
    }
    brief = {
      topic: pick.topic,
      keyword: pick.keyword,
      type: pick.type,
      typesFilter: pick.types,
      cluster: pick.cluster,
      author: "DrinkBring",
    };
  } else {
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
    brief = {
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
  }

  // Pre-flight: a full article is one of the priciest actions — block (with the
  // estimate surfaced to the client) before spending a Claude call we can't pay for.
  const charge = costOf("blog.generate");
  const gate = await canAfford(charge.credits);
  if (!gate.ok) return insufficientCredits(gate);

  const result = await generateBlogPost(brief);
  if (result.ok) {
    await logActivity({
      action: "blog.generate",
      entityType: "blog_post",
      entityId: result.id,
      entityLabel: result.title ?? brief.topic,
      url: result.slug ? `https://drinkbring.com/article/${result.slug}` : null,
      status: "generated",
      metadata: {
        keyword: brief.keyword,
        type: brief.type,
        words: result.wordCount,
        products: result.productsUsed,
        auto: body.auto ? true : undefined,
      },
    });
    await recordUsage({
      action: "blog.generate",
      credits: charge.credits,
      rawUsd: charge.rawUsd,
      rawEur: charge.rawEur,
      entityType: "blog_post",
      entityId: result.id,
      entityLabel: result.title ?? brief.topic,
      metadata: { keyword: brief.keyword, type: brief.type, words: result.wordCount },
    });
  }
  return NextResponse.json(result, { status: result.ok ? 201 : 500 });
}
