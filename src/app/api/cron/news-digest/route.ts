/**
 * POST /api/cron/news-digest
 *
 * Daily news digest. Caller: Supabase pg_cron via pg_net.http_post at
 * 05:00 UTC (08:00 Sofia) — separate from sync-all so a slow scrape can
 * never starve the digest of its time budget.
 * Auth: X-Cron-Secret header matched constant-time against env.CRON_SECRET.
 *
 *   curl -X POST https://drinkbring-dashboard.vercel.app/api/cron/news-digest \
 *        -H "X-Cron-Secret: <secret>" -d '{}'
 *
 * Also writes one row to cron_runs (summary.stage = "news_digest") so the
 * audit trail covers both daily jobs.
 */
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { generateNewsDigest } from "@/lib/news-digest";
import { getSupabaseSystemClient } from "@/lib/supabase/system";
import { recordUsage } from "@/lib/credits";
import { costOf } from "@/lib/credits/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300; // feeds ~10s + one Claude call; plenty of slack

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
  const summary = await generateNewsDigest();
  const finishedAt = new Date().toISOString();
  const durationMs = Date.now() - new Date(startedAt).getTime();

  // System spend: meter it (with the service-role client, no user session) but
  // never block — a cron cannot pop a confirm dialog. Only when Claude ran.
  if (summary.ok && summary.itemsScanned > 0) {
    const charge = costOf("news.digest");
    await recordUsage(
      {
        action: "news.digest",
        credits: charge.credits,
        rawUsd: charge.rawUsd,
        rawEur: charge.rawEur,
        entityType: "digest",
        entityLabel: "Новинарски дайджест (по график)",
        metadata: { scanned: summary.itemsScanned, picked: summary.itemsPicked },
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
      p_summary: { stage: "news_digest", ...summary } as unknown as Record<
        string,
        unknown
      >,
    });
    if (error) console.error("cron_run_log (digest) failed:", error.message);
  } catch (e) {
    console.error("cron_run_log (digest) threw:", (e as Error).message);
  }

  return NextResponse.json(summary, { status: 200 });
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    note: "POST with X-Cron-Secret header. GET is for liveness checks only.",
  });
}
