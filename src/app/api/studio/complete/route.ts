import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { finishStudioJob } from "@/lib/studio";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { recordUsage } from "@/lib/credits";
import { costOfUsd, UNIT_USD } from "@/lib/credits/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Completion webhook for the remote render worker. The worker calls this once a
 * job finishes (success or failure). We finish the studio_jobs row and, on
 * success, meter the real spend here — keeping pricing in one place (pricing.ts)
 * rather than duplicating it in the Python worker.
 *
 * Auth: a shared Bearer secret (STUDIO_WORKER_SECRET), identical on both sides.
 */
function authorized(req: Request): boolean {
  const secret = process.env.STUDIO_WORKER_SECRET;
  if (!secret) return false;
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const a = Buffer.from(token);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

type Body = {
  jobId?: string;
  ok?: boolean;
  videoUrl?: string | null;
  posterUrl?: string | null;
  duration?: number | null;
  images?: number | null;
  error?: string | null;
};

export async function POST(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const jobId = body.jobId;
  if (!jobId) return NextResponse.json({ error: "jobId is required" }, { status: 400 });

  if (!body.ok) {
    await finishStudioJob({
      id: jobId,
      status: "failed",
      errorMessage: (body.error ?? "Render failed").slice(0, 500),
    });
    return NextResponse.json({ ok: true });
  }

  await finishStudioJob({
    id: jobId,
    status: "ready",
    videoUrl: body.videoUrl ?? null,
    posterUrl: body.posterUrl ?? null,
    durationSec: body.duration ?? null,
  });

  // Meter the real spend: one storyboard call + one kie.ai image per rendered
  // still (the worker reports the actual count). Attribute it to the operator
  // who started the job (studio_jobs.created_by) via the service-role client.
  const sb = getSupabaseAdminClient();
  let actorUserId: string | null = null;
  let productName: string | null = null;
  let beats: number | null = null;
  if (sb) {
    const { data } = await sb
      .from("studio_jobs")
      .select("created_by, product_name, beats")
      .eq("id", jobId)
      .maybeSingle();
    const row = data as { created_by?: string | null; product_name?: string | null; beats?: number | null } | null;
    actorUserId = row?.created_by ?? null;
    productName = row?.product_name ?? null;
    beats = row?.beats ?? null;
  }
  const images = body.images ?? beats ?? 6;
  const charge = costOfUsd(UNIT_USD.storyboard + images * UNIT_USD.kieImage);
  await recordUsage(
    {
      action: "video.generate",
      credits: charge.credits,
      rawUsd: charge.rawUsd,
      rawEur: charge.rawEur,
      entityType: "studio_job",
      entityId: jobId,
      entityLabel: productName,
      metadata: { images, remote: true },
    },
    { system: true, actorUserId },
  );

  return NextResponse.json({ ok: true });
}
