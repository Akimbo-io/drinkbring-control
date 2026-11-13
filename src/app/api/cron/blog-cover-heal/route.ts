/**
 * POST /api/cron/blog-cover-heal
 *
 * Repairs at most ONE coverless auto-draft per run, with the full serverless
 * budget available for just the two images. Meant to run FREQUENTLY (pg_cron,
 * every ~15 min): the twice-weekly drafting run does article + cover serially
 * and sometimes gets killed at Vercel's 300s cap mid-cover, leaving a coverless
 * draft. This dedicated pass never races the article, so it always has the whole
 * budget for the images and closes that gap within minutes instead of waiting
 * for the next Tue/Fri drafting run. No-op (and free) when every AI draft
 * already has a cover.
 *
 * Images render on kie.ai by default (BLOG_AI_PROVIDER / IMAGE_AI_PROVIDER, see
 * src/lib/image-ai-provider.ts), ASYNC across runs: one run submits the hero +
 * cover and logs the job (summary.healed.pending/job), the next runs poll it
 * and store the images when kie is done. No run ever waits for a render, so
 * none can hang. A draft whose images failed is put in backoff (1h cooldown,
 * max 3 failed tries per 24h; a job older than 45 min counts as failed,
 * src/lib/cover-heal-backoff.ts) so a persistent failure can't burn a paid
 * render every 15 minutes.
 *
 * Auth: X-Cron-Secret header, constant-time vs env.CRON_SECRET.
 * Writes one row to cron_runs (summary.stage = "blog_cover_heal").
 */
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { healOldestCoverlessDraftDetailed } from "@/lib/blog-autodraft";
import { getSupabaseSystemClient } from "@/lib/supabase/system";
import { recordUsage } from "@/lib/credits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300; // submit/poll only; the store step downloads + composites two images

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
    return NextResponse.json(
      { error: "CRON_SECRET not configured on server" },
      { status: 500 },
    );
  }
  if (!safeSecretEq(got, expected)) {
    return NextResponse.json({ error: "bad secret" }, { status: 401 });
  }

  const startedAt = new Date().toISOString();
  const { healed, waiting } = await healOldestCoverlessDraftDetailed();
  const finishedAt = new Date().toISOString();
  const durationMs = Date.now() - new Date(startedAt).getTime();

  const summary = {
    stage: "blog_cover_heal",
    ok: healed ? healed.ok : true,
    healed: healed ?? undefined,
    skipped: healed
      ? undefined
      : waiting > 0
        ? `${waiting} чернови без корица чакат нов опит след неуспех (пауза 1 ч, до 3 опита на ден)`
        : "няма чернови без корица",
    waiting: waiting || undefined,
  };

  // Meter the real image spend as SYSTEM spend, same posture as the drafting
  // cron. A no-op run (nothing to heal) or a failed render carries no charge.
  if (healed?.ok && healed.charge) {
    const c = healed.charge;
    await recordUsage(
      {
        action: "blog.image",
        credits: c.credits,
        rawUsd: c.rawUsd,
        rawEur: c.rawEur,
        entityType: "blog_post",
        entityId: healed.id,
        entityLabel: healed.title ?? "Авто-чернова",
        metadata: { auto: true, heal: true, images: healed.imagesOk },
      },
      { system: true },
    );
  }

  try {
    const sb = await getSupabaseSystemClient();
    const { error } = await sb.rpc("cron_run_log", {
      p_started_at: startedAt,
      p_finished_at: finishedAt,
      p_duration_ms: durationMs,
      p_ok: summary.ok,
      p_summary: summary as unknown as Record<string, unknown>,
    });
    if (error) console.error("cron_run_log (cover-heal) failed:", error.message);
  } catch (e) {
    console.error("cron_run_log (cover-heal) threw:", (e as Error).message);
  }

  return NextResponse.json(summary, { status: 200 });
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    note: "POST with X-Cron-Secret header. GET is for liveness checks only.",
  });
}
