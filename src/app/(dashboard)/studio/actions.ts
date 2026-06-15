"use server";

import { getAuthUser } from "@/lib/auth";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export async function deleteStudioJob(id: string): Promise<{ error?: string }> {
  if (!(await getAuthUser())) return { error: "Unauthorized" };

  const sb = getSupabaseAdminClient();
  if (!sb) return { error: "Service unavailable" };

  // Best-effort: remove storage artifacts before deleting the row.
  await sb.storage
    .from("studio")
    .remove([`jobs/${id}/final.mp4`, `jobs/${id}/poster.jpg`])
    .catch(() => {});

  const { error } = await sb.from("studio_jobs").delete().eq("id", id);
  if (error) return { error: error.message };
  return {};
}
