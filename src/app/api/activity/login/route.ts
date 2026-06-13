/**
 * POST /api/activity/login
 *
 * Records an "auth.login" event for the Дневник after a worker signs in. The
 * login itself happens client-side via Supabase; the browser calls this once
 * the session cookie is set, so getAuthUser() (and the activity_log RPC's
 * auth.uid()) resolve to the user who just logged in.
 *
 * Best-effort: returns ok even if there's no session yet — a missed login
 * event must never block sign-in.
 */
import { NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  const user = await getAuthUser();
  if (user) {
    await logActivity({
      action: "auth.login",
      entityType: "session",
      summary: "Вход в таблото",
      status: "login",
    });
  }
  return NextResponse.json({ ok: true });
}
