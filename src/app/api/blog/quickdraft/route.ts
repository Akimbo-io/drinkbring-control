/**
 * POST /api/blog/quickdraft — one-click draft from the seed calendar.
 *
 * Picks the next uncovered brief from SEED_CALENDAR (or refreshes the stalest
 * one) and generates a full draft. Same picker the daily cron uses, but
 * auth-gated for the operator instead of cron-secret, and force: true so it
 * always produces a fresh draft on demand regardless of the daily idempotency
 * guard or BLOG_AUTODRAFT_ENABLED flag.
 */
import { NextResponse } from "next/server";
import { generateDailyDraft } from "@/lib/blog-autodraft";
import { getAuthUser, unauthorized } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST() {
  if (!(await getAuthUser())) return unauthorized();
  const summary = await generateDailyDraft({ force: true });
  return NextResponse.json(summary, { status: summary.ok ? 201 : 500 });
}
