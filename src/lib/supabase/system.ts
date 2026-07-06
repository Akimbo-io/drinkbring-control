import { getSupabaseAdminClient } from "./admin";
import { getSupabaseServerClient } from "./server";

/**
 * Supabase client for SYSTEM write paths that run WITHOUT a user session — the
 * pg_cron sync/scrape, the CloudCart webhook, background/studio sweeps.
 *
 * These call SECURITY DEFINER mutation RPCs that db/045 revokes from `anon`.
 * With no session cookie the anon server client authenticates as `anon` and
 * would be denied, so system paths must use the SERVICE-ROLE client (which has
 * EXECUTE via `service_role` and bypasses RLS). The key is server-only
 * (no NEXT_PUBLIC_ prefix), so it never reaches the browser.
 *
 * Falls back to the anon server client ONLY when SUPABASE_SERVICE_ROLE_KEY is
 * absent (local demo) — where db/045 is not applied either, so anon still works.
 * This makes deploying the code a no-op until db/045 is applied: while anon
 * still has EXECUTE, either client succeeds; once revoked, the service-role
 * client is the one carrying the system writes.
 */
export async function getSupabaseSystemClient() {
  return getSupabaseAdminClient() ?? (await getSupabaseServerClient());
}
