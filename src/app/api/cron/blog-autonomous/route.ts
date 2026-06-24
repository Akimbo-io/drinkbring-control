/**
 * POST /api/cron/blog-autonomous
 *
 * The "Автономен режим" driver. Caller: Supabase pg_cron via pg_net.http_post,
 * daily at 06:00 UTC (09:00 Sofia) — after the 04:00 auto-draft, so there's a
 * fresh draft to ship if cadence calls for one. Runs lib/blog-autonomous, which
 * is a NO-OP unless the blog_autonomous flag is ON (flipped from the /blog
 * toggle). Even then, nothing reaches the live shop until BLOG_PUBLISH_ENABLED
 * is also "true" — until then every run is a SIMULATION.
 *
 * Auth: X-Cron-Secret header matched constant-time against env.CRON_SECRET.
 * A body of {"force": true} runs the loop even with the flag off (manual test).
 *
 * Writes one row to cron_runs (summary.stage = "blog_autonomous"). Generate +
 * image spend (when the loop had to make a draft) is metered as SYSTEM spend.
 */
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runAutonomousBlog } from "@/lib/blog-autonomous";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { recordUsage } from "@/lib/credits";
import { costOf } from "@/lib/credits/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300; // may generate an article (~2min) + images (~1-2min)

function safeSecretEq(a: string | null, b: string | undefined): boolean {
  if (!a || !b) return false;
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export async function POST(req: Request) {
  const expected = process.env.CRON_SECRET;
  const got = req.headers.get("x-cron-secret");
  if (!expected) {
    return NextResponse.json({ error: "CRON_SECRET not configured on server" }, { status: 500 });
  }
  if (!safeSecretEq(got, expected)) {
    return NextResponse.json({ error: "bad secret" }, { status: 401 });
  }

  let force = false;
  try {
    const body = (await req.json()) as { force?: boolean };
    force = body?.force === true;
  } catch {
    // empty/invalid body → force stays false (the normal cron call sends {})
  }

  const startedAt = new Date().toISOString();
  const summary = await runAutonomousBlog({ force });
  const finishedAt = new Date().toISOString();
  const durationMs = Date.now() - new Date(startedAt).getTime();

  // Meter the work the loop actually did, as SYSTEM spend (never blocked):
  //  - a generated draft → blog.generate
  //  - its cover/hero step → blog.image (real cost from how many rendered)
  // Publishing itself costs nothing (it's a CloudCart write, no model call).
  if (summary.generated?.ok) {
    const c = costOf("blog.generate");
    await recordUsage(
      {
        action: "blog.generate",
        credits: c.credits,
        rawUsd: c.rawUsd,
        rawEur: c.rawEur,
        entityType: "blog_post",
        entityId: summary.generated.id ?? null,
        entityLabel: summary.generated.title ?? "Автономна чернова",
        metadata: { auto: true, autonomous: true, words: summary.generated.wordCount },
      },
      { system: true },
    );
  }
  if (summary.generated?.image?.ok && summary.generated.image.charge) {
    const c = summary.generated.image.charge;
    await recordUsage(
      {
        action: "blog.image",
        credits: c.credits,
        rawUsd: c.rawUsd,
        rawEur: c.rawEur,
        entityType: "blog_post",
        entityId: summary.generated.id ?? null,
        entityLabel: summary.generated.title ?? "Автономна чернова",
        metadata: { auto: true, autonomous: true, images: summary.generated.image.imagesOk },
      },
      { system: true },
    );
  }

  try {
    const sb = await getSupabaseServerClient();
    const { error } = await sb.rpc("cron_run_log", {
      p_started_at: startedAt,
      p_finished_at: finishedAt,
      p_duration_ms: durationMs,
      p_ok: summary.ok,
      p_summary: { stage: "blog_autonomous", ...summary } as unknown as Record<string, unknown>,
    });
    if (error) console.error("cron_run_log (autonomous) failed:", error.message);
  } catch (e) {
    console.error("cron_run_log (autonomous) threw:", (e as Error).message);
  }

  return NextResponse.json(summary, { status: 200 });
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    note: "POST with X-Cron-Secret header. GET is for liveness checks only.",
  });
}
