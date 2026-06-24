/**
 * app_settings — tiny key/value store for dashboard settings that must be
 * toggled from the UI and read by the crons (db/040). Reads + writes use the
 * service-role admin client so they work in EVERY context: server components,
 * route handlers, and the cron (which has no user session, so an RLS read as
 * `authenticated` would return nothing). Write permission is enforced by the
 * caller — the toggle route is owner-only; this lib is just the raw accessor.
 */
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export async function getSetting<T = unknown>(key: string): Promise<T | null> {
  const sb = getSupabaseAdminClient();
  if (!sb) return null;
  const { data, error } = await sb
    .from("app_settings")
    .select("value")
    .eq("key", key)
    .maybeSingle();
  if (error || !data) return null;
  return (data as { value: T }).value;
}

export async function setSetting(
  key: string,
  value: unknown,
  updatedBy?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  const sb = getSupabaseAdminClient();
  if (!sb) return { ok: false, error: "needs SUPABASE_SERVICE_ROLE_KEY configured" };
  const { error } = await sb.from("app_settings").upsert(
    {
      key,
      value,
      updated_by: updatedBy ?? null,
      updated_at: new Date().toISOString(),
    } as never,
    { onConflict: "key" },
  );
  return error ? { ok: false, error: error.message } : { ok: true };
}

/* ── blog_autonomous: the fully-autonomous blog flag ────────────────────────
 * `enabled` only turns the cadence-driven generate→publish LOOP on. Real
 * publishing still requires BLOG_PUBLISH_ENABLED=true (env); while that is off
 * the loop runs in simulation and writes nothing live. */
export async function isAutonomousBlogEnabled(): Promise<boolean> {
  const v = await getSetting<{ enabled?: boolean }>("blog_autonomous");
  return v?.enabled === true;
}

export async function setAutonomousBlog(
  enabled: boolean,
  updatedBy?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  return setSetting("blog_autonomous", { enabled }, updatedBy);
}
