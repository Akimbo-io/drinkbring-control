/**
 * Long Claude-connector jobs (images, descriptions, blog articles).
 *
 * An MCP tool call must answer quickly, but an article takes 1-3 minutes and a
 * catalog scene up to 8. So the tool registers a row in the existing
 * background_jobs table (db/036, src/lib/jobs.ts), answers with its id at once,
 * and does the work in Next's after() (within this route's 300 s budget). The
 * job_status tool reads the row back. created_by is set to the member, so the
 * job also shows in their task tray in the dashboard.
 *
 * Work that can outlive the request (a slow kie.ai scene) parks its state in
 * the job's `result` (stage + task id) and job_status finishes it by polling,
 * the same submit+poll pattern the review screen uses (src/lib/scene-poll.ts).
 */
import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { finishJob, startJob, type JobKind } from "@/lib/jobs";
import { runAsActor, type RequestActor } from "@/lib/request-actor";

export type McpJobRow = {
  id: string;
  kind: string;
  status: "queued" | "running" | "ready" | "failed" | "cancelled";
  label: string | null;
  payload: { via?: string; actorUserId?: string; [k: string]: unknown } | null;
  result: Record<string, unknown> | null;
  progress: string | null;
  error_message: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
};

/** What a job body returns: done (with a result) or parked (still going). */
export type JobOutcome =
  | { done: true; result: Record<string, unknown>; progress?: string }
  | { done: false; result: Record<string, unknown>; progress: string };

/** Store intermediate state on a running job (service role, the row is ours). */
export async function parkJob(id: string, result: Record<string, unknown>, progress: string): Promise<void> {
  const sb = getSupabaseAdminClient();
  if (!sb) return;
  await sb
    .from("background_jobs")
    .update({ result, progress, updated_at: new Date().toISOString() } as never)
    .eq("id", id);
}

export async function startMcpJob(input: {
  actor: RequestActor;
  kind: string;
  label: string;
  entityType?: string | null;
  entityId?: string | null;
  payload?: Record<string, unknown>;
  run: (jobId: string) => Promise<JobOutcome>;
}): Promise<string> {
  const id = randomUUID();
  const payload = { ...(input.payload ?? {}), via: "claude", actorUserId: input.actor.userId, tokenId: input.actor.tokenId };
  await startJob({
    id,
    kind: input.kind as JobKind,
    label: input.label,
    payload,
    entityType: input.entityType ?? null,
    entityId: input.entityId ?? null,
  });
  // The RPC stamps created_by = auth.uid(), which is null without a session.
  // Attribute the job to the member so it shows in their task tray.
  const sb = getSupabaseAdminClient();
  if (sb) {
    await sb.from("background_jobs").update({ created_by: input.actor.userId } as never).eq("id", id);
  }
  const actor = input.actor;
  after(() =>
    runAsActor(actor, async () => {
      try {
        const out = await input.run(id);
        if (out.done) {
          await finishJob({ id, status: "ready", result: out.result, progress: out.progress ?? null });
        } else {
          await parkJob(id, out.result, out.progress);
        }
      } catch (e) {
        await finishJob({ id, status: "failed", errorMessage: (e as Error).message || "грешка" });
      }
    }),
  );
  return id;
}

/** The job, only if it belongs to this member and came from the connector. */
export async function getMcpJob(id: string, actor: RequestActor): Promise<McpJobRow | null> {
  const sb = getSupabaseAdminClient();
  if (!sb) return null;
  const { data, error } = await sb
    .from("background_jobs")
    .select("id, kind, status, label, payload, result, progress, error_message, created_at, started_at, finished_at")
    .eq("id", id)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as McpJobRow;
  if (row.payload?.via !== "claude" || row.payload?.actorUserId !== actor.userId) return null;
  return row;
}
