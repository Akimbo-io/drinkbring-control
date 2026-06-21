/**
 * GET /api/jobs - active background jobs for the current user (drives the
 * global tasks tray). RLS scopes rows to the caller; getActiveJobs sweeps
 * stale 'running' rows and includes jobs finished in the last 60s.
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { getActiveJobs } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await getAuthUser())) return unauthorized();
  return NextResponse.json({ jobs: await getActiveJobs() });
}
