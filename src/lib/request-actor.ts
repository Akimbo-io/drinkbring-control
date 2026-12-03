/**
 * Request actor: "who is doing this" for requests that carry no browser session.
 *
 * The Claude connector (src/app/api/mcp/[token]/route.ts) authenticates with a
 * personal secret link instead of a Supabase cookie. It resolves the link to a
 * dashboard member and runs every tool inside runAsActor(), so the SAME code the
 * UI routes use sees that member:
 *
 *   - getAuthUser() / getCurrentProfile()  -> the member (src/lib/auth.ts)
 *   - getSupabaseServerClient()           -> the service-role client, because
 *                                            there is no user JWT to forward
 *                                            (src/lib/supabase/server.ts)
 *   - logActivity()                        -> stamped with the member's id and
 *                                            metadata.via = "claude"
 *   - recordUsage()                        -> charged to the member (the RPC's
 *                                            p_actor_user_id, made for exactly
 *                                            this: spends without a session)
 *   - getRequester()                       -> the member (change requests)
 *
 * Outside runAsActor() nothing changes: getRequestActor() is null and every
 * helper behaves exactly as before. Only the MCP route ever enters it.
 */
import { AsyncLocalStorage } from "node:async_hooks";

export type RequestActor = {
  userId: string;
  email: string | null;
  displayName: string | null;
  role: "owner" | "worker";
  /** Where the request came from; stamped into activity metadata. */
  via: "claude";
  /** Id of the personal link used (never the secret itself). */
  tokenId: string;
};

const storage = new AsyncLocalStorage<RequestActor>();

/** Run `fn` (and everything it awaits) as `actor`. */
export function runAsActor<T>(actor: RequestActor, fn: () => T): T {
  return storage.run(actor, fn);
}

/** The actor of the current request, or null for normal browser/cron requests. */
export function getRequestActor(): RequestActor | null {
  return storage.getStore() ?? null;
}

/** Minimal Supabase-User-shaped object for callers of getAuthUser(). */
export function actorAsUser(actor: RequestActor) {
  return {
    id: actor.userId,
    email: actor.email ?? undefined,
    app_metadata: {},
    user_metadata: { display_name: actor.displayName ?? undefined, via: actor.via },
    aud: "authenticated",
    created_at: "",
  };
}
