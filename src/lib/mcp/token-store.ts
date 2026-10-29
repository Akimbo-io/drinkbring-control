/**
 * Personal Claude links: storage (see token-core.ts for the pure part).
 *
 * No migration: everything lives in the existing app_settings key/value table
 * (db/040), service-role only.
 *   - `mcp_tokens`               the list (hash, label, owner, created, revoked)
 *   - `mcp_token_used:<id>`      last-used time, one row per link, so the
 *                                 frequent "last used" stamp never rewrites the
 *                                 list (a stale rewrite could undo a revoke)
 *
 * List writes are compare-and-swap on app_settings.updated_at, retried a few
 * times, so two owners creating/revoking at once cannot lose each other's change.
 */
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  addToken,
  normalizeStore,
  resolveToken,
  revokeToken,
  toViews,
  type McpTokenRecord,
  type McpTokenStore,
  type McpTokenView,
  type ResolveOutcome,
} from "@/lib/mcp/token-core";

const KEY = "mcp_tokens";
const USED_PREFIX = "mcp_token_used:";
/** Only stamp "last used" this often per link per server instance. */
const USED_THROTTLE_MS = 5 * 60_000;

type Row = { value: unknown; updated_at: string };

async function readRow(): Promise<{ store: McpTokenStore; updatedAt: string | null } | null> {
  const sb = getSupabaseAdminClient();
  if (!sb) return null;
  const { data, error } = await sb
    .from("app_settings")
    .select("value, updated_at")
    .eq("key", KEY)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = data as Row | null;
  return { store: normalizeStore(row?.value), updatedAt: row?.updated_at ?? null };
}

/** Read-modify-write with compare-and-swap. `mutate` returns null to abort. */
async function casUpdate<T>(
  mutate: (store: McpTokenStore) => { store: McpTokenStore; result: T } | null,
  updatedBy: string | null,
): Promise<T | null> {
  const sb = getSupabaseAdminClient();
  if (!sb) throw new Error("needs SUPABASE_SERVICE_ROLE_KEY configured");
  for (let attempt = 0; attempt < 4; attempt++) {
    const cur = await readRow();
    if (!cur) throw new Error("needs SUPABASE_SERVICE_ROLE_KEY configured");
    const next = mutate(cur.store);
    if (!next) return null;
    if (cur.updatedAt == null) {
      const { error } = await sb
        .from("app_settings")
        .insert({ key: KEY, value: next.store, updated_by: updatedBy } as never);
      if (!error) return next.result;
      if (error.code !== "23505") throw new Error(error.message);
      continue; // someone created the row first: re-read and retry
    }
    const { data, error } = await sb
      .from("app_settings")
      .update({ value: next.store, updated_by: updatedBy } as never)
      .eq("key", KEY)
      .eq("updated_at", cur.updatedAt)
      .select("key");
    if (error) throw new Error(error.message);
    if (Array.isArray(data) && data.length > 0) return next.result;
    // updated_at moved under us: another write landed. Re-read and retry.
  }
  throw new Error("Записът не успя (едновременна промяна). Опитай пак.");
}

export async function createMcpToken(input: {
  label: string;
  ownerUserId: string;
  ownerEmail: string | null;
  createdBy: string | null;
}): Promise<{ token: string; record: McpTokenRecord }> {
  const out = await casUpdate((store) => {
    const r = addToken(store, input);
    return { store: r.store, result: { token: r.token, record: r.record } };
  }, input.createdBy);
  if (!out) throw new Error("Връзката не беше създадена.");
  return out;
}

/** Revoke by id. Returns the record, or null when the id is unknown. */
export async function revokeMcpToken(id: string, by: string | null): Promise<McpTokenRecord | null> {
  return casUpdate((store) => {
    const next = revokeToken(store, id, by);
    if (!next) return null;
    const rec = next.tokens.find((t) => t.id === id)!;
    return { store: next, result: rec };
  }, by);
}

export async function listMcpTokens(): Promise<McpTokenView[]> {
  const sb = getSupabaseAdminClient();
  if (!sb) return [];
  const cur = await readRow().catch(() => null);
  if (!cur) return [];
  const lastUsed = new Map<string, string>();
  const { data } = await sb
    .from("app_settings")
    .select("key, value")
    .like("key", `${USED_PREFIX}%`)
    .limit(500);
  for (const r of (data ?? []) as Array<{ key: string; value: { at?: string } | null }>) {
    if (r.value?.at) lastUsed.set(r.key.slice(USED_PREFIX.length), r.value.at);
  }
  return toViews(cur.store, lastUsed);
}

export type ResolveResult = ResolveOutcome | { ok: false; reason: "unconfigured" };

/** Plain token -> its record (or why not). One app_settings read. */
export async function resolveMcpToken(token: string): Promise<ResolveResult> {
  const cur = await readRow().catch(() => null);
  if (!cur) return { ok: false, reason: "unconfigured" };
  return resolveToken(cur.store, token);
}

const lastStamp = new Map<string, number>();

/** Best-effort "last used" stamp, throttled. Never throws. */
export async function touchMcpToken(id: string): Promise<void> {
  const now = Date.now();
  const prev = lastStamp.get(id) ?? 0;
  if (now - prev < USED_THROTTLE_MS) return;
  lastStamp.set(id, now);
  try {
    const sb = getSupabaseAdminClient();
    if (!sb) return;
    await sb
      .from("app_settings")
      .upsert(
        { key: `${USED_PREFIX}${id}`, value: { at: new Date(now).toISOString() } } as never,
        { onConflict: "key" },
      );
  } catch {
    /* a missed stamp is harmless */
  }
}
