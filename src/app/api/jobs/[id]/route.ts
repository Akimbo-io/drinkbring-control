/**
 * GET /api/jobs/[id] - one background job's status/result (drives useJob).
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { getJob } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  if (!(await getAuthUser())) return unauthorized();
  const { id } = await ctx.params;
  return NextResponse.json({ job: await getJob(id) });
}
