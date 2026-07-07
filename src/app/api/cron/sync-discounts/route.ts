/**
 * POST /api/cron/sync-discounts
 *
 * Storefront discount sweep. Caller: Supabase pg_cron via pg_net.http_post.
 * Auth: X-Cron-Secret header matched constant-time against env.CRON_SECRET.
 *
 *   curl -X POST https://drinkbring-dashboard.vercel.app/api/cron/sync-discounts \
 *        -H "X-Cron-Secret: <secret>" -d '{}'
 *
 * Separate from /api/cron/sync-all because the paginated category sweep is
 * ~2-3 min — too heavy to ride the nightly sync+scrape+match inside one 300s
 * function. Writes products.discount_price; never throws (errors land in the
 * JSON body + cron_runs).
 */
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runDiscountSync } from "@/lib/cron-orchestrator";
import { getSupabaseSystemClient } from "@/lib/supabase/system";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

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

  let summary;
  try {
    summary = await runDiscountSync();
  } catch (e) {
    summary = {
      ok: false,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 0,
      stages: [],
      error: (e as Error).message,
    };
  }

  // Record a cron_runs row for the Дневник / audit (best-effort).
  let runId: number | null = null;
  try {
    const sb = await getSupabaseSystemClient();
    const { data } = await sb.rpc("cron_run_log", {
      p_started_at: summary.startedAt,
      p_finished_at: summary.finishedAt,
      p_duration_ms: summary.durationMs,
      p_ok: summary.ok,
      p_summary: summary as unknown as Record<string, unknown>,
    });
    runId = data != null ? Number(data) : null;
  } catch (e) {
    console.error("cron_run_log (discounts) failed:", (e as Error).message);
  }

  await logActivity({
    action: "catalog.resync",
    entityType: "system",
    summary: "Обновяване на промоционални цени",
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
