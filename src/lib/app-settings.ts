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
 * publishing still requires live mode (see isLiveMode below); while that is off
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

/* ── live_mode: the master test/live switch (db/042) ─────────────────────────
 * The single gate that decides whether the dashboard's APPROVED actions WRITE
 * to the real shop (live) or only SIMULATE (test). Replaces the per-surface env
 * flags BLOG_PUBLISH_ENABLED / SOCIAL_PUBLISH_ENABLED / CLOUDCART_PUSH_ENABLED.
 *
 * The safe state is the fallback: a missing row, an unconfigured admin client,
 * or the env break-glass LIVE_MODE_LOCKED=true all resolve to test. The
 * break-glass can only ever RESTRICT (force test) — it can never turn live on —
 * so a dev can hard-kill live writes without touching the DB or the UI.
 *
 * Owner-only to flip (enforced in /api/settings/live-mode). The switch itself
 * pushes nothing; it only decides whether the next manual approval is real. */
export async function isLiveMode(): Promise<boolean> {
  return (await readLiveMode()) === true;
}

/** true / false, or null when the switch could not be read just now. */
async function readLiveMode(): Promise<boolean | null> {
  if (process.env.LIVE_MODE_LOCKED === "true") return false;
  const sb = getSupabaseAdminClient();
  if (!sb) return false;
  const { data, error } = await sb.from("app_settings").select("value").eq("key", "live_mode").maybeSingle();
  if (error) return null;
  return (data as { value?: { enabled?: boolean } } | null)?.value?.enabled === true;
}

/** Thrown instead of writing to the shop or Buffer. Nothing was sent. */
export class TestModeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TestModeError";
  }
}

/**
 * The backstop inside the shop and Buffer connections: returns only in live
 * mode. Asked before EVERY write. A short database hiccup is retried by the
 * database client itself (503 and network errors), so it does not stop a write.
 */
export async function requireLiveMode(): Promise<void> {
  const live = await readLiveMode();
  if (live) return;
  throw new TestModeError(
    live === false
      ? "Таблото е в режим „Проба“, затова нищо не е изпратено. Собственикът може да го превключи на „На живо“ в Настройки."
      : "Не успях да проверя дали таблото е „На живо“, затова нищо не е изпратено. Опитай пак след малко.",
  );
}

export async function setLiveMode(
  enabled: boolean,
  updatedBy?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  return setSetting("live_mode", { enabled }, updatedBy);
}
