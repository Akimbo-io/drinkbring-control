/**
 * Credits — server-side metering + balance helpers.
 *
 * Mirrors the activity-log design (db/033 / lib/activity-log.ts):
 *   - recordUsage()  — the WRITER. Every billable action calls it after success;
 *                      it debits the shared balance via the credits_record_usage()
 *                      RPC, which stamps auth.uid() (or an explicit actor for
 *                      deferred server jobs). NEVER throws — a metering failure
 *                      must not break the action that triggered it, and it
 *                      cleanly no-ops before db/036 is applied.
 *   - canAfford()    — the pre-flight GATE for interactive actions. Reads the
 *                      balance and compares. FAILS OPEN (never blocks) when the
 *                      balance is unknown (not configured / pre-migration) so the
 *                      dashboard keeps working until credits go live.
 *   - topUpCredits() — owner-only refill (the RPC enforces the role).
 *   - getCreditLedger() / getCreditBalance() — readers for the /credits page.
 *
 * Pricing math lives in ./pricing (pure, client-safe). This module is
 * server-only (it touches Supabase) — never import it from a client component.
 */
import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { formatEur } from "./pricing";
import { getRequestActor } from "@/lib/request-actor";

/** db/036 not applied yet, or RPC/table missing from the schema cache. */
function isMissingMigration(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (["PGRST202", "PGRST205", "42P01", "42883"].includes(err.code ?? "")) return true;
  const msg = (err.message ?? "").toLowerCase();
  return msg.includes("does not exist") || msg.includes("schema cache");
}

async function serverClient() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  try {
    return await getSupabaseServerClient();
  } catch {
    return null;
  }
}

export type RecordUsageArgs = {
  action: string;
  /** Whole credits to debit. Values <= 0 are a no-op. */
  credits: number;
  rawUsd?: number | null;
  rawEur?: number | null;
  entityType?: string | null;
  entityId?: string | number | null;
  entityLabel?: string | null;
  metadata?: Record<string, unknown> | null;
};

export type RecordUsageOpts = {
  /** Use the service-role client (cron / deferred jobs with no user session). */
  system?: boolean;
  /** Actor to attribute a system/deferred spend to (ignored when a session exists). */
  actorUserId?: string | null;
};

/**
 * Debit the shared balance for one billable action. Never throws; no-ops before
 * db/036 is applied or when credits aren't configured.
 */
export async function recordUsage(
  args: RecordUsageArgs,
  opts: RecordUsageOpts = {},
): Promise<void> {
  const credits = Math.round(args.credits);
  if (!Number.isFinite(credits) || credits <= 0) return;
  // Claude connector (src/lib/request-actor.ts): no session, so charge through
  // the service role with the member behind the personal link as the actor, the
  // path the RPC already has for deferred jobs (p_actor_user_id). Same price,
  // same balance; only the attribution source differs.
  const actor = getRequestActor();
  if (actor) {
    opts = { ...opts, system: true, actorUserId: opts.actorUserId ?? actor.userId };
    args = { ...args, metadata: { ...(args.metadata ?? {}), via: actor.via } };
  }
  try {
    const sb = opts.system ? getSupabaseAdminClient() : await serverClient();
    if (!sb) return;
    const { error } = await sb.rpc("credits_record_usage", {
      p_action: args.action,
      p_credits: credits,
      p_raw_usd: args.rawUsd ?? null,
      p_raw_eur: args.rawEur ?? null,
      p_entity_type: args.entityType ?? null,
      p_entity_id: args.entityId != null ? String(args.entityId) : null,
      p_entity_label: args.entityLabel ?? null,
      p_actor_user_id: opts.actorUserId ?? null,
      p_metadata: (args.metadata ?? {}) as Record<string, unknown>,
    });
    if (error && !isMissingMigration(error)) {
      console.error(`credits_record_usage(${args.action}) failed:`, error.message);
    }
  } catch (e) {
    console.error(`credits_record_usage(${args.action}) threw:`, (e as Error).message);
  }
}

/** Current shared balance, or null when unknown (not configured / pre-migration). */
export async function getCreditBalance(): Promise<number | null> {
  try {
    const sb = await serverClient();
    if (!sb) return null;
    const { data, error } = await sb
      .from("credit_account")
      .select("balance_credits")
      .eq("id", 1)
      .maybeSingle();
    if (error) {
      if (!isMissingMigration(error)) console.error("getCreditBalance failed:", error.message);
      return null;
    }
    return data ? Number((data as { balance_credits: number }).balance_credits) : 0;
  } catch {
    return null;
  }
}

export type AffordCheck = { ok: boolean; balance: number | null; needed: number };

/**
 * Pre-flight: can the account cover `needed` credits? An unknown balance
 * (pre-migration / not configured) FAILS OPEN — we never block real work just
 * because credits aren't wired up yet.
 */
export async function canAfford(needed: number): Promise<AffordCheck> {
  const balance = await getCreditBalance();
  if (balance == null) return { ok: true, balance: null, needed };
  return { ok: balance >= needed, balance, needed };
}

/**
 * Standard 402 body for a blocked action. The user-facing Bulgarian text is in
 * BOTH `error` and `message`: most client triggers surface `error` through their
 * humanizeError() (which passes Cyrillic through), so putting it there makes the
 * block message show up everywhere without touching each component. `code` is
 * the stable machine handle.
 */
export function insufficientCredits(check: AffordCheck): NextResponse {
  const have = check.balance ?? 0;
  const message = `Няма достатъчно средства: нужни ${formatEur(check.needed)}, налични ${formatEur(have)}. Захрани от „Баланс”.`;
  return NextResponse.json(
    {
      error: message,
      code: "insufficient_credits",
      message,
      needed: check.needed,
      balance: have,
    },
    { status: 402 },
  );
}

/** Owner-only refill. The credits_topup() RPC enforces the owner role. */
export async function topUpCredits(
  credits: number,
  note?: string | null,
): Promise<{ ok: boolean; balance?: number; error?: string }> {
  try {
    const sb = await serverClient();
    if (!sb) return { ok: false, error: "Supabase не е конфигуриран." };
    const { data, error } = await sb.rpc("credits_topup", {
      p_credits: Math.round(credits),
      p_note: note ?? null,
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true, balance: Number(data) };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export type LedgerEntry = {
  id: number;
  at: string;
  kind: "debit" | "topup" | "adjust" | string;
  action: string;
  credits: number;
  balanceAfter: number;
  rawEur: number | null;
  entityLabel: string | null;
  note: string | null;
  actorId: string | null;
  actorName: string;
};

type LedgerRow = {
  id: number;
  actor_user_id: string | null;
  kind: string;
  action: string;
  credits: number;
  balance_after: number;
  raw_eur: number | string | null;
  entity_label: string | null;
  note: string | null;
  created_at: string;
};

/** Recent ledger entries (newest first) with the actor resolved to a name. */
export async function getCreditLedger(limit = 100): Promise<LedgerEntry[]> {
  const sb = await serverClient();
  if (!sb) return [];
  const { data, error } = await sb
    .from("credit_ledger")
    .select(
      "id, actor_user_id, kind, action, credits, balance_after, raw_eur, entity_label, note, created_at",
    )
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) {
    if (!isMissingMigration(error)) console.error("getCreditLedger failed:", error.message);
    return [];
  }
  const rows = (data ?? []) as LedgerRow[];

  const actorIds = Array.from(
    new Set(rows.map((r) => r.actor_user_id).filter((id): id is string => id != null)),
  );
  const names = new Map<string, string>();
  if (actorIds.length > 0) {
    const { data: profs } = await sb
      .from("profiles")
      .select("user_id, display_name")
      .in("user_id", actorIds);
    for (const p of (profs ?? []) as { user_id: string; display_name: string | null }[]) {
      names.set(p.user_id, p.display_name ?? "Работник");
    }
  }

  return rows.map((r) => ({
    id: r.id,
    at: r.created_at,
    kind: r.kind,
    action: r.action,
    credits: Number(r.credits),
    balanceAfter: Number(r.balance_after),
    rawEur: r.raw_eur != null ? Number(r.raw_eur) : null,
    entityLabel: r.entity_label,
    note: r.note,
    actorId: r.actor_user_id,
    actorName: r.actor_user_id
      ? names.get(r.actor_user_id) ?? "Работник"
      : "Система",
  }));
}
