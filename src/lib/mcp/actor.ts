/**
 * Personal link -> dashboard member, for the Claude connector route.
 * Same rule as getAuthUser(): a deactivated member (profiles.active=false) is
 * turned away even though their link was never revoked.
 */
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { resolveMcpToken } from "@/lib/mcp/token-store";
import { rejectionMessage } from "@/lib/mcp/token-core";
import type { RequestActor } from "@/lib/request-actor";

export type ActorResolution =
  | { ok: true; actor: RequestActor }
  | { ok: false; status: 401 | 503; message: string };

export async function resolveActor(token: string): Promise<ActorResolution> {
  const res = await resolveMcpToken(token);
  if (!res.ok) {
    return {
      ok: false,
      status: res.reason === "unconfigured" ? 503 : 401,
      message: rejectionMessage(res.reason),
    };
  }
  const rec = res.record;
  const sb = getSupabaseAdminClient();
  if (!sb) return { ok: false, status: 503, message: rejectionMessage("unconfigured") };
  const { data, error } = await sb
    .from("profiles")
    .select("display_name, role, active")
    .eq("user_id", rec.ownerUserId)
    .maybeSingle();
  if (error) return { ok: false, status: 503, message: rejectionMessage("unconfigured") };
  const p = data as { display_name: string | null; role: string | null; active: boolean | null } | null;
  // Fail CLOSED here (unlike getAuthUser's fail-open on a query error): a link
  // is a long-lived bearer secret, so no profile = no access.
  if (!p || p.active === false) return { ok: false, status: 401, message: rejectionMessage("inactive") };
  return {
    ok: true,
    actor: {
      userId: rec.ownerUserId,
      email: rec.ownerEmail,
      displayName: p.display_name ?? rec.label,
      role: p.role === "owner" ? "owner" : "worker",
      via: "claude",
      tokenId: rec.id,
    },
  };
}
