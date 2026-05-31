/**
 * Server-side loaders for the AI-description push system.
 *
 * - getPendingPushes()  — products with AI text not yet on the live shop
 * - getRecentPushes()   — recent log entries for the history sidebar
 */
import { getSupabaseServerClient } from "@/lib/supabase/server";

export type PendingPushRow = {
  id: number;
  url: string;
  name: string;
  cloudcart_id: number;
  ai_enriched_at: string | null;
  cloudcart_pushed_at: string | null;
  shop_description: string | null;
  proposed_description: string | null;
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

export async function getPendingPushes(limit = 50): Promise<PendingPushRow[]> {
  const sb = await client();
  if (!sb) return [];
  const { data, error } = await sb
    .from("products_pending_push")
    .select(
      "id, url, name, cloudcart_id, ai_enriched_at, cloudcart_pushed_at, shop_description, proposed_description",
    )
    .order("ai_enriched_at", { ascending: false })
    .limit(limit);
  if (error) {
    console.error("getPendingPushes failed:", error.message);
    return [];
  }
  return (data ?? []) as PendingPushRow[];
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

export function isLivePushEnabled(): boolean {
  return process.env.CLOUDCART_PUSH_ENABLED === "true";
}
