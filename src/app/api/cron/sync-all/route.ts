/**
 * POST /api/cron/sync-all
 *
 * Daily cron entry point. Caller: Supabase pg_cron via pg_net.http_post.
 * Auth: X-Cron-Secret header matched constant-time against env.CRON_SECRET.
 *
 *   curl -X POST https://drinkbring-dashboard.vercel.app/api/cron/sync-all \
 *        -H "X-Cron-Secret: <secret>" -d '{}'
 *
 * Returns a JSON summary with per-stage timings, counts, errors. Also writes
 * one row to cron_runs for the dashboard / audit. Never throws — partial
 * failures are encoded in the response body so the cron caller can log them
 * without retries multiplying writes.
 */
import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { timingSafeEqual } from "node:crypto";
import { runDailyCron } from "@/lib/cron-orchestrator";
import { getSupabaseSystemClient } from "@/lib/supabase/system";
import { logActivity } from "@/lib/activity-log";
import { COMPETITOR_PRICES_TAG } from "@/lib/competitors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300; // Vercel Hobby cap. Stages designed to fit.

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

  // Write a "started" row up front so we have a trace even if the function
  // is killed mid-flight (300s Hobby cap). We update with the real summary
  // when work finishes via cron_run_update.
  const startedAt = new Date().toISOString();
  let runId: number | null = null;
  try {
    const sb = await getSupabaseSystemClient();
    const { data, error } = await sb.rpc("cron_run_log", {
      p_started_at: startedAt,
      p_finished_at: startedAt,
      p_duration_ms: 0,
      p_ok: false,
      p_summary: { status: "started" } as unknown as Record<string, unknown>,
    });
    if (error) console.error("cron_run_log (start) failed:", error.message);
    else runId = Number(data);
  } catch (e) {
    console.error("cron_run_log (start) threw:", (e as Error).message);
  }

  let summary;
  try {
    summary = await runDailyCron(async (partial) => {
      if (runId == null) return;
      const sb = await getSupabaseSystemClient();
      await sb.rpc("cron_run_update", {
        p_id: runId,
        p_finished_at: partial.finishedAt,
        p_duration_ms: partial.durationMs,
        p_ok: partial.ok,
        p_summary: partial as unknown as Record<string, unknown>,
      });
    });
  } catch (e) {
    summary = {
      ok: false,
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - new Date(startedAt).getTime(),
      stages: [],
      error: (e as Error).message,
    };
  }

  // Update the started row with the final summary.
  if (runId != null) {
    try {
      const sb = await getSupabaseSystemClient();
      const { error } = await sb.rpc("cron_run_update", {
        p_id: runId,
        p_finished_at: summary.finishedAt,
        p_duration_ms: summary.durationMs,
        p_ok: summary.ok,
        p_summary: summary as unknown as Record<string, unknown>,
      });
      if (error) console.error("cron_run_update failed:", error.message);
    } catch (e) {
      console.error("cron_run_update threw:", (e as Error).message);
    }
  }

  // Fresh scrape landed: mark the cached competitor snapshot stale so the
  // dashboard picks up today's prices (stale-while-revalidate) instead of
  // waiting for the 24h backstop.
  if (summary.ok) revalidateTag(COMPETITOR_PRICES_TAG, "max");

  // System event for the Дневник — no user session here, so it records with a
  // null actor and shows as "Система".
  await logActivity({
    action: "catalog.resync",
    entityType: "system",
    summary: "Нощно обновяване (каталог + конкуренти)",
    status: summary.ok ? "done" : "failed",
    metadata: { run_id: runId, duration_ms: summary.durationMs },
  });

  return NextResponse.json({ run_id: runId, ...summary }, { status: 200 });
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    note: "POST with X-Cron-Secret header. GET is for liveness checks only.",
  });
}
