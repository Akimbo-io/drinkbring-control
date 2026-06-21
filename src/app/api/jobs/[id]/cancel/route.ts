/**
 * POST /api/jobs/[id]/cancel - mark a job cancelled. Best-effort: the upstream
 * Claude/KIE call isn't interrupted, but the tray drops it and any late result
 * is ignored.
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { finishJob } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  if (!(await getAuthUser())) return unauthorized();
  const { id } = await ctx.params;
  await finishJob({ id, status: "cancelled" });
  return NextResponse.json({ ok: true });
}
