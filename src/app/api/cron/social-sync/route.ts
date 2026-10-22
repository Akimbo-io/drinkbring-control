/**
 * POST /api/cron/social-sync
 *
 * Publish-state sync for posts handed to Buffer, plus the direct Instagram
 * queue (start due posts, finish processing reels: instagram-queue.ts).
 * Caller: Supabase pg_cron via pg_net.http_post (db/054). Auth: X-Cron-Secret header
 * matched constant-time against env.CRON_SECRET, like the other cron routes.
 *
 *   curl -X POST https://drinkbring-dashboard.vercel.app/api/cron/social-sync \
 *        -H "X-Cron-Secret: <secret>" -d '{}'
 *
 * Moves rows scheduled -> published (with published_at from Buffer's sentAt)
 * or scheduled -> failed, and writes a Дневник entry for each. Never throws;
 * a missing Buffer key returns ok with `skipped`.
 */
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { syncScheduledPosts } from "@/lib/social-sync";
import { runInstagramQueue, type IgQueueSummary } from "@/lib/instagram-queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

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
    return NextResponse.json({ error: "CRON_SECRET not configured on server" }, { status: 500 });
  }
  if (!safeSecretEq(got, expected)) {
    return NextResponse.json({ error: "bad secret" }, { status: 401 });
  }
  const startedAt = new Date().toISOString();
  let summary;
  try {
    summary = await syncScheduledPosts();
  } catch (e) {
    summary = { ok: false, checked: 0, published: 0, failed: 0, missing: 0, unchanged: 0, errors: [(e as Error).message] };
  }
  let instagram: IgQueueSummary | { error: string };
  try {
    instagram = await runInstagramQueue();
  } catch (e) {
    instagram = { error: (e as Error).message };
  }
  return NextResponse.json({ startedAt, finishedAt: new Date().toISOString(), ...summary, instagram }, { status: 200 });
}

export async function GET() {
  return NextResponse.json({ ok: true, note: "POST with X-Cron-Secret header. GET is for liveness checks only." });
}
