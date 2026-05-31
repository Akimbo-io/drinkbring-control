import { createClient } from "@supabase/supabase-js";

/**
 * Server-ONLY Supabase client using the service-role key.
 *
 * Service role BYPASSES Row Level Security, so this must never be imported into
 * a client component. It is safe-by-construction: SUPABASE_SERVICE_ROLE_KEY has
 * no NEXT_PUBLIC_ prefix, so Next never inlines it into the browser bundle — a
 * stray client import would get a null client, not the key.
 *
 * Use for reads of tables that are intentionally NOT anon-readable (PII / inbox
 * bodies — see db/021_lock_sensitive_reads.sql). Returns null when the
 * service-role env is absent (local demo), so callers degrade to empty exactly
 * like the anon path does.
 */
let cached: ReturnType<typeof createClient> | null = null;

export function getSupabaseAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  if (!cached) {
    cached = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cached;
}
