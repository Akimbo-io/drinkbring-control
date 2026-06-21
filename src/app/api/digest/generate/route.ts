/**
 * POST /api/digest/generate
 *
 * Manual "Генерирай сега" trigger from /digest. Same pipeline as the cron
 * route, gated on a logged-in session instead of the cron secret. Safe to
 * re-run — today's digest row is replaced, never duplicated.
 */
import { NextRequest, NextResponse } from "next/server";
import { generateNewsDigest } from "@/lib/news-digest";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { canAfford, insufficientCredits, recordUsage } from "@/lib/credits";
import { costOf } from "@/lib/credits/pricing";
import { startJob, finishJob, failJob } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  if (!(await getAuthUser())) return unauthorized();

  // Optional background-job id: when present, the client watches the job row
  // instead of this response, so the work survives navigating away.
  let jobId: string | null = null;
  try {
    const body = (await req.json()) as { job_id?: unknown };
    if (typeof body.job_id === "string" && body.job_id) jobId = body.job_id;
  } catch {
    /* no body / not JSON - behave exactly as before */
  }

  const charge = costOf("news.digest");
  const gate = await canAfford(charge.credits);
  if (!gate.ok) return insufficientCredits(gate);

  if (jobId) {
    await startJob({
      id: jobId,
      kind: "digest",
      label: "Правя новинарски бюлетин",
      entityType: "digest",
    });
  }

  try {
    const summary = await generateNewsDigest();
    if (summary.ok) {
      await logActivity({
        action: "digest.generate",
        entityType: "digest",
        entityLabel: "Новинарски дайджест",
        status: "generated",
      });
      // Charge only when a Claude call actually happened (fresh items scanned).
      // A day with nothing fresh short-circuits before the model and is free.
      if (summary.itemsScanned > 0) {
        await recordUsage({
          action: "news.digest",
          credits: charge.credits,
          rawUsd: charge.rawUsd,
          rawEur: charge.rawEur,
          entityType: "digest",
          entityLabel: "Новинарски дайджест",
          metadata: { scanned: summary.itemsScanned, picked: summary.itemsPicked },
        });
      }
    }

    if (jobId) {
      if (summary.ok) {
        await finishJob({
          id: jobId,
          status: "ready",
          result: { ok: true, digestId: summary.digestId },
        });
      } else {
        await failJob(jobId, summary.error ?? "digest generation failed");
      }
    }

    return NextResponse.json(summary, { status: summary.ok ? 200 : 500 });
  } catch (e) {
    if (jobId) await failJob(jobId, (e as Error).message);
    throw e;
  }
}
