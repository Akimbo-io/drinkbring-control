/**
 * Unified activity log — the single source for the "Дневник" (/log) page.
 *
 * Two halves:
 *   - logActivity()   — the WRITER. Every action route calls this; it records
 *                       one row in activity_events via the activity_log() RPC,
 *                       which stamps auth.uid() so the event is attributed to
 *                       the worker who did it (or to "Система" when the cron
 *                       runs with no user session).
 *   - getActivityLog() — the READER. Returns a time-sorted feed with the actor
 *                       resolved to a display name + role.
 *
 * Defensive: while db/033 is not applied yet, activity_events doesn't exist —
 * the reader falls back to the legacy per-table merge (audit-log.ts) and the
 * writer quietly no-ops, so nothing breaks before the migration lands.
 */
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getAuditLog } from "@/lib/audit-log";
import { getRequestActor } from "@/lib/request-actor";
import type { AuditEntry, AuditMode } from "@/lib/audit-log";

/** A logged action. Free-form, but these are the ones we emit today. */
export type ActivityAction =
  | "description.push"
  | "description.revert"
  | "description.refine"
  | "price.push"
  | "price.revert"
  | "price.dismiss"
  | "price.restore"
  | "blog.publish"
  | "blog.update"
  | "social.publish"
  | "competitor.refresh"
  | "catalog.resync"
  | "catalog.enrich"
  | "catalog.describe"
  | "catalog.create"
  | "catalog.upload"
  | "digest.generate"
  | "blog.generate"
  | "blog.image"
  | "blog.review"
  | "blog.delete"
  | "social.draft"
  | "social.image"
  | "social.video"
  | "studio.generate"
  | "studio.delete"
  | "member.invite"
  | "member.update"
  | "auth.login"
  | (string & {});

/** Feed grouping used by the filter chips. Derived from the action prefix. */
export type ActivityKind =
  | "description"
  | "price"
  | "blog"
  | "social"
  | "member"
  | "system";

export type ActivityEntry = Omit<AuditEntry, "kind" | "mode" | "status"> & {
  kind: ActivityKind;
  action: string;
  /** Machine status — mapped to a BG label by the feed, raw shown as fallback. */
  status: string;
  /** null for non-store actions (login, refresh, member changes) — no badge. */
  mode: AuditMode | null;
  /** auth user id of who did it (null = system/automated). */
  actorId: string | null;
  /** Friendly name for display + the worker filter. "Система" when no actor. */
  actorName: string;
  /** 'owner' | 'worker' | null (null for system or pre-profile users). */
  actorRole: string | null;
};

export type LogActivityArgs = {
  action: ActivityAction;
  entityType?: string | null;
  entityId?: string | number | null;
  entityLabel?: string | null;
  url?: string | null;
  summary?: string | null;
  before?: string | null;
  after?: string | null;
  mode?: AuditMode | null;
  status?: string | null;
  metadata?: Record<string, unknown> | null;
};

async function client() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  try {
    // activity_log stamps actor_user_id = auth.uid() (db/033). Prefer the
    // session client so a user's action is attributed to THEM. Only when there
    // is no session (cron / webhook) fall back to the service-role client — it
    // records a null actor (a "system" event) AND is the path that still has
    // EXECUTE after db/045 revokes activity_log from anon. Using service-role
    // unconditionally would mis-attribute every user action as "Система".
    const sb = await getSupabaseServerClient();
    const {
      data: { user },
    } = await sb.auth.getUser();
    if (user) return sb;
    return getSupabaseAdminClient() ?? sb;
  } catch {
    return null;
  }
}

type Sb = NonNullable<Awaited<ReturnType<typeof client>>>;

/** db/033 not applied: missing relation/function. */
function isMissingMigration(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (["PGRST202", "PGRST205", "42P01", "42883"].includes(err.code ?? "")) return true;
  const msg = (err.message ?? "").toLowerCase();
  return msg.includes("does not exist") || msg.includes("schema cache");
}

/**
 * Record one action. Never throws — a logging failure must not break the
 * action that triggered it. No-ops cleanly before db/033 is applied.
 */
export async function logActivity(args: LogActivityArgs): Promise<void> {
  // Claude connector (src/lib/request-actor.ts): there is no session for the
  // activity_log() RPC to read auth.uid() from, so it would record "Система".
  // Write the row directly with the service role instead, stamped with the
  // member behind the personal link and tagged via: "claude" for the Дневник.
  const actor = getRequestActor();
  if (actor) {
    try {
      const admin = getSupabaseAdminClient();
      if (!admin) return;
      const { error } = await admin.from("activity_events").insert({
        actor_user_id: actor.userId,
        action: args.action,
        entity_type: args.entityType ?? null,
        entity_id: args.entityId != null ? String(args.entityId) : null,
        entity_label: args.entityLabel ?? null,
        url: args.url ?? null,
        summary: args.summary ?? null,
        before_text: args.before ?? null,
        after_text: args.after ?? null,
        mode: args.mode ?? null,
        status: args.status ?? null,
        metadata: { ...(args.metadata ?? {}), via: actor.via, mcp_token_id: actor.tokenId },
      } as never);
      if (error && !isMissingMigration(error)) {
        console.error(`activity_events insert (${args.action}, via claude) failed:`, error.message);
      }
    } catch (e) {
      console.error(`activity_events insert (${args.action}, via claude) threw:`, (e as Error).message);
    }
    return;
  }
  try {
    const sb = await client();
    if (!sb) return;
    const { error } = await sb.rpc("activity_log", {
      p_action: args.action,
      p_entity_type: args.entityType ?? null,
      p_entity_id: args.entityId != null ? String(args.entityId) : null,
      p_entity_label: args.entityLabel ?? null,
      p_url: args.url ?? null,
      p_summary: args.summary ?? null,
      p_before: args.before ?? null,
      p_after: args.after ?? null,
      p_mode: args.mode ?? null,
      p_status: args.status ?? null,
      p_metadata: (args.metadata ?? {}) as Record<string, unknown>,
    });
    if (error && !isMissingMigration(error)) {
      console.error(`activity_log(${args.action}) failed:`, error.message);
    }
  } catch (e) {
    console.error(`activity_log(${args.action}) threw:`, (e as Error).message);
  }
}

/** Plain-text snippet of a (possibly HTML) before/after value for the table. */
function snippet(text: string | null | undefined, max = 120): string | null {
  if (!text) return null;
  const plain = text
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return null;
  return plain.length > max ? `${plain.slice(0, max).trimEnd()}…` : plain;
}

function kindForAction(action: string): ActivityKind {
  const head = action.split(".")[0];
  switch (head) {
    case "description":
      return "description";
    case "price":
      return "price";
    case "blog":
      return "blog";
    case "social":
      return "social";
    case "member":
      return "member";
    default:
      return "system"; // competitor.refresh, catalog.*, digest.*, auth.login, …
  }
}

type EventRow = {
  id: number;
  actor_user_id: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  entity_label: string | null;
  url: string | null;
  summary: string | null;
  before_text: string | null;
  after_text: string | null;
  mode: AuditMode | null;
  status: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
};

/** user_id → {name, role} from profiles, for the actor column + worker filter. */
async function loadProfiles(
  sb: Sb,
  userIds: string[],
): Promise<Map<string, { name: string; role: string | null }>> {
  const map = new Map<string, { name: string; role: string | null }>();
  if (userIds.length === 0) return map;
  const { data, error } = await sb
    .from("profiles")
    .select("user_id, display_name, role")
    .in("user_id", userIds);
  if (error) {
    console.error("activity-log profiles lookup failed:", error.message);
    return map;
  }
  for (const r of (data ?? []) as { user_id: string; display_name: string | null; role: string | null }[]) {
    map.set(r.user_id, { name: r.display_name ?? "Работник", role: r.role });
  }
  return map;
}

/** cloudcart_id → {name, url} for product events that didn't store a label. */
async function loadProductsByCloudcartId(
  sb: Sb,
  ccIds: number[],
): Promise<Map<number, { name: string; url: string | null }>> {
  const map = new Map<number, { name: string; url: string | null }>();
  if (ccIds.length === 0) return map;
  const { data, error } = await sb
    .from("products")
    .select("cloudcart_id, name, url")
    .in("cloudcart_id", ccIds);
  if (error) {
    console.error("activity-log products lookup failed:", error.message);
    return map;
  }
  for (const r of (data ?? []) as { cloudcart_id: number; name: string; url: string | null }[]) {
    map.set(r.cloudcart_id, { name: r.name, url: r.url });
  }
  return map;
}

/**
 * The merged activity feed for /log — newest first, up to `limit` entries.
 * Falls back to the legacy per-table merge while db/033 is unapplied.
 */
export async function getActivityLog(limit = 200): Promise<ActivityEntry[]> {
  const sb = await client();
  if (!sb) return [];

  const { data, error } = await sb
    .from("activity_events")
    .select(
      "id, actor_user_id, action, entity_type, entity_id, entity_label, url, summary, before_text, after_text, mode, status, metadata, created_at",
    )
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    if (isMissingMigration(error)) {
      // Pre-migration: keep the page working off the old per-table readers.
      return (await getAuditLog(limit)).map((e) => ({
        ...e,
        kind: kindForAction(e.kind),
        action: e.kind,
        actorId: null,
        actorName: e.actor ?? "Система",
        actorRole: null,
      }));
    }
    console.error("getActivityLog failed:", error.message);
    return [];
  }

  const rows = (data ?? []) as EventRow[];
  const actorIds = Array.from(
    new Set(rows.map((r) => r.actor_user_id).filter((id): id is string => id != null)),
  );
  // Resolve product name/url by cloudcart_id for product events that didn't
  // store a label — keeps emit sites lean (they pass only the id).
  const ccIds = Array.from(
    new Set(
      rows
        .filter((r) => r.entity_type === "product" && r.entity_id != null)
        .map((r) => Number(r.entity_id))
        .filter((n) => Number.isFinite(n)),
    ),
  );
  const [profiles, productsByCc] = await Promise.all([
    loadProfiles(sb, actorIds),
    loadProductsByCloudcartId(sb, ccIds),
  ]);

  // Newest LIVE price state per product: a "pushed" event is revertable only
  // while nothing live (a newer push or a revert) supersedes it.
  const newestLivePrice = new Map<string, number>();
  for (const r of rows) {
    if (r.action !== "price.push" && r.action !== "price.revert") continue;
    if (r.mode !== "на живо") continue;
    if (r.status !== "pushed" && r.status !== "reverted") continue;
    const key = r.entity_id ?? "";
    if (!newestLivePrice.has(key)) newestLivePrice.set(key, r.id);
  }

  return rows.map((r) => {
    const actor = r.actor_user_id ? profiles.get(r.actor_user_id) : null;
    const meta = (r.metadata ?? {}) as Record<string, unknown>;
    const prevEur = Number(meta.previous_price_eur);
    const revertable =
      r.action === "price.push" &&
      r.mode === "на живо" &&
      r.status === "pushed" &&
      Number.isFinite(prevEur) &&
      newestLivePrice.get(r.entity_id ?? "") === r.id;

    const product =
      r.entity_type === "product" && r.entity_id != null
        ? productsByCc.get(Number(r.entity_id))
        : undefined;

    return {
      id: `event-${r.id}`,
      at: r.created_at,
      kind: kindForAction(r.action),
      action: r.action,
      title: r.entity_label ?? product?.name ?? r.summary ?? r.action,
      url: r.url ?? product?.url ?? null,
      before: snippet(r.before_text),
      after: snippet(r.after_text) ?? r.summary,
      mode: r.mode,
      status: r.status ?? "pushed",
      actor: actor?.name ?? (r.actor_user_id ? "Работник" : null),
      actorId: r.actor_user_id,
      actorName: actor?.name ?? (r.actor_user_id ? "Работник" : "Система"),
      actorRole: actor?.role ?? null,
      revertable,
      priceRevert: revertable
        ? {
            cloudcartId: Number(meta.cloudcart_id ?? r.entity_id),
            variantId: Number(meta.variant_id),
            previousPriceEur: prevEur,
            pushedPriceEur: Number.isFinite(Number(meta.pushed_price_eur))
              ? Number(meta.pushed_price_eur)
              : null,
          }
        : undefined,
    };
  });
}
