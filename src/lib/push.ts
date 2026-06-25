/**
 * Server-side loaders for the AI-description push system.
 *
 * - getPendingPushes()  — products with AI text not yet on the live shop
 * - getRecentPushes()   — recent log entries for the history sidebar
 * - getPushCounts()     — cheap totals from the push log (live vs simulated)
 */
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { isLiveMode } from "@/lib/app-settings";

export type PendingPushRow = {
  id: number;
  url: string;
  name: string;
  cloudcart_id: number;
  ai_enriched_at: string | null;
  cloudcart_pushed_at: string | null;
  shop_description: string | null;
  proposed_description: string | null;
  /** Operator-approved text/time (db/029); null until that migration lands. */
  approved_text: string | null;
  approved_at: string | null;
};

export type PushStatus = "dry_run" | "pushed" | "reverted" | "failed" | "rejected";

export type PushLogRow = {
  id: number;
  cloudcart_id: number;
  status: PushStatus;
  dry_run: boolean;
  http_status: number | null;
  error_message: string | null;
  created_at: string;
};

async function client() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  try {
    return await getSupabaseServerClient();
  } catch {
    return null;
  }
}

const PENDING_BASE_COLUMNS =
  "id, url, name, cloudcart_id, ai_enriched_at, cloudcart_pushed_at, shop_description, proposed_description";

export async function getPendingPushes(limit = 50): Promise<PendingPushRow[]> {
  const sb = await client();
  if (!sb) return [];
  // Approval columns arrive with db/029. Try the full shape first; if the
  // migration hasn't been applied yet (unknown column), retry without them so
  // the queue keeps working instead of crashing.
  const full = await sb
    .from("products_pending_push")
    .select(`${PENDING_BASE_COLUMNS}, approved_text, approved_at`)
    .order("ai_enriched_at", { ascending: false })
    .limit(limit);
  if (!full.error) return (full.data ?? []) as PendingPushRow[];

  const fallback = await sb
    .from("products_pending_push")
    .select(PENDING_BASE_COLUMNS)
    .order("ai_enriched_at", { ascending: false })
    .limit(limit);
  if (fallback.error) {
    console.error("getPendingPushes failed:", fallback.error.message);
    return [];
  }
  return (fallback.data ?? []).map((row) => ({
    ...(row as Omit<PendingPushRow, "approved_text" | "approved_at">),
    approved_text: null,
    approved_at: null,
  })) as PendingPushRow[];
}

export async function getPendingPushCount(): Promise<number> {
  const sb = await client();
  if (!sb) return 0;
  const { count, error } = await sb
    .from("products_pending_push")
    .select("*", { count: "exact", head: true });
  if (error) console.error("getPendingPushCount failed:", error.message);
  return count ?? 0;
}

/**
 * Head-only count of pending rows already approved by an operator (db/029).
 * Returns 0 when the migration isn't applied yet — the UI then simply shows
 * no "одобрени" split, which is the correct pre-migration behavior.
 */
export async function getPendingApprovedCount(): Promise<number> {
  const sb = await client();
  if (!sb) return 0;
  const { count, error } = await sb
    .from("products_pending_push")
    .select("*", { count: "exact", head: true })
    .not("approved_at", "is", null);
  if (error) return 0; // approved_at column missing → feature stays hidden
  return count ?? 0;
}

export type PushCounts = {
  /** Log rows with status "pushed" — live PATCHes that actually landed. */
  pushed: number;
  /** Log rows with status "dry_run" — simulations and training-mode approvals. */
  simulated: number;
};

/** Head-only counts over products_push_log for the catalog pipeline strip. */
export async function getPushCounts(): Promise<PushCounts> {
  const sb = await client();
  if (!sb) return { pushed: 0, simulated: 0 };
  const [live, sim] = await Promise.all([
    sb
      .from("products_push_log")
      .select("*", { count: "exact", head: true })
      .eq("status", "pushed"),
    sb
      .from("products_push_log")
      .select("*", { count: "exact", head: true })
      .eq("status", "dry_run"),
  ]);
  if (live.error) console.error("getPushCounts (pushed) failed:", live.error.message);
  if (sim.error) console.error("getPushCounts (dry_run) failed:", sim.error.message);
  return { pushed: live.count ?? 0, simulated: sim.count ?? 0 };
}

export async function getRecentPushes(limit = 20): Promise<PushLogRow[]> {
  const sb = await client();
  if (!sb) return [];
  const { data, error } = await sb
    .from("products_push_log")
    .select("id, cloudcart_id, status, dry_run, http_status, error_message, created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) {
    console.error("getRecentPushes failed:", error.message);
    return [];
  }
  return (data ?? []) as PushLogRow[];
}

/**
 * Whether approved pushes write to the live shop. Now governed by the single
 * master switch (app_settings.live_mode, db/042) instead of a per-surface env
 * flag, so the catalog/competitors/log badges track the same toggle as the
 * commit routes. Async because the switch is read from the DB.
 */
export async function isLivePushEnabled(): Promise<boolean> {
  return isLiveMode();
}
