/**
 * POST /api/social/plan/generate  { month: "YYYY-MM", job_id?: string }
 *
 * Builds (or rebuilds) the month's content plan: one Claude call over the
 * in-stock catalog, the competitor price position and the Bulgarian retail
 * calendar. Runs as a background job when the client sends a job id, so the
 * ~30-60 s call survives navigating away. Slots already turned into drafts
 * are kept; planned ones are replaced.
 */
import { NextRequest, NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { canAfford, insufficientCredits, recordUsage } from "@/lib/credits";
import { costOf } from "@/lib/credits/pricing";
import { startJob, finishJob, failJob } from "@/lib/jobs";
import { generateContentPlan, monthLabelBg, parseMonth } from "@/lib/social-plan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  if (!(await getAuthUser())) return unauthorized();

  let body: { month?: unknown; job_id?: unknown } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const month = parseMonth(body.month);
  if (!month) return NextResponse.json({ error: "month (YYYY-MM) is required" }, { status: 400 });
  const jobId = typeof body.job_id === "string" && body.job_id ? body.job_id : null;

  const charge = costOf("social.plan");
  const gate = await canAfford(charge.credits);
  if (!gate.ok) return insufficientCredits(gate);

  if (jobId) {
    await startJob({ id: jobId, kind: "social.plan", label: `Правя план за ${monthLabelBg(month)}`, entityType: "content_plan", entityId: month });
  }

  try {
    const result = await generateContentPlan(month);
    if (result.ok) {
      await logActivity({
        action: "social.plan",
        entityType: "content_plan",
        entityId: result.planId,
        entityLabel: monthLabelBg(month),
        summary: `План за ${monthLabelBg(month)}: ${result.slots} публикации`,
        status: "generated",
        metadata: { products_considered: result.productsConsidered },
      });
      await recordUsage({
        action: "social.plan",
        credits: charge.credits,
        rawUsd: charge.rawUsd,
        rawEur: charge.rawEur,
        entityType: "content_plan",
        entityId: result.planId,
        entityLabel: monthLabelBg(month),
      });
    }
    if (jobId) {
      if (result.ok) await finishJob({ id: jobId, status: "ready", result: { ok: true, planId: result.planId, month } });
      else await failJob(jobId, result.error ?? "plan generation failed");
    }
    return NextResponse.json(result, { status: result.ok ? 200 : 500 });
  } catch (e) {
    if (jobId) await failJob(jobId, (e as Error).message);
    throw e;
  }
}
