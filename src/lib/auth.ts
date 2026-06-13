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

export type Profile = {
  userId: string;
  displayName: string | null;
  role: "owner" | "worker";
  active: boolean;
};

/**
 * The caller's profile (display name + role) from db/033, or null when not
 * logged in / not configured. Returns null (not a crash) when the profiles
 * table doesn't exist yet, so owner-gated routes simply deny until migrated.
 */
export async function getCurrentProfile(): Promise<Profile | null> {
  try {
    const sb = await getSupabaseServerClient();
    const {
      data: { user },
    } = await sb.auth.getUser();
    if (!user) return null;
    const { data, error } = await sb
      .from("profiles")
      .select("user_id, display_name, role, active")
      .eq("user_id", user.id)
      .maybeSingle();
    if (error || !data) return null;
    return {
      userId: data.user_id,
      displayName: data.display_name,
      role: data.role === "owner" ? "owner" : "worker",
      active: data.active !== false,
    };
  } catch {
    return null;
  }
}

/** True only for an active owner — the gate for member-management actions. */
export async function isOwner(): Promise<boolean> {
  const p = await getCurrentProfile();
  return p?.role === "owner" && p.active;
}

/** Standard 401 for unauthenticated API callers. */
export function unauthorized() {
  return NextResponse.json({ error: "unauthorized" }, { status: 401 });
}

/** 403 for authenticated-but-not-allowed callers (e.g. a worker hitting an owner route). */
export function forbidden() {
  return NextResponse.json(
    { error: "forbidden", message: "Само собственик може да управлява екипа." },
    { status: 403 },
  );
}
