/**
 * POST /api/digest/generate
 *
 * Manual "Генерирай сега" trigger from /digest. Same pipeline as the cron
 * route, gated on a logged-in session instead of the cron secret. Safe to
 * re-run — today's digest row is replaced, never duplicated.
 */
import { NextResponse } from "next/server";
import { generateNewsDigest } from "@/lib/news-digest";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST() {
  if (!(await getAuthUser())) return unauthorized();
  const summary = await generateNewsDigest();
  if (summary.ok) {
    await logActivity({
      action: "digest.generate",
      entityType: "digest",
      entityLabel: "Новинарски дайджест",
      status: "generated",
    });
  }
  return NextResponse.json(summary, { status: summary.ok ? 200 : 500 });
}
