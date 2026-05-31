/**
 * Server-side auth helpers for API route handlers.
 *
 * The proxy (middleware) gates page navigation, but Next's docs are explicit
 * that the matcher must NOT be the only authz layer — a request can reach a
 * route handler without passing through it. So every mutating / cost-incurring
 * route calls requireUser() itself.
 *
 * Self-authenticating machine endpoints (CloudCart webhook, pg_cron) verify a
 * shared secret instead and do not use these helpers.
 */
import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";

/** The authenticated Supabase user, or null (also null if auth isn't configured). */
export async function getAuthUser() {
  try {
    const sb = await getSupabaseServerClient();
    const {
      data: { user },
    } = await sb.auth.getUser();
    return user ?? null;
  } catch {
    return null;
  }
}

/** Standard 401 for unauthenticated API callers. */
export function unauthorized() {
  return NextResponse.json({ error: "unauthorized" }, { status: 401 });
}
