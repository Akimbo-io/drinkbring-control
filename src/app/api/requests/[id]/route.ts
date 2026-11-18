/**
 * PATCH /api/requests/[id] — Anchor team only: move a request through
 * new -> accepted / rejected -> in_progress -> done and leave the decision
 * the requester sees. Body: { status, decision_note? }
 */
import { NextRequest, NextResponse } from "next/server";
import { forbidden, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { getRequester, setRequestStatus, STATUS_LABEL, type RequestStatus } from "@/lib/change-requests";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUSES: RequestStatus[] = ["new", "accepted", "in_progress", "done", "rejected"];

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const who = await getRequester();
  if (!who) return unauthorized();
  if (!who.isAnchor) return forbidden();
  const { id } = await ctx.params;
  const rid = Number(id);
  if (!Number.isFinite(rid)) return NextResponse.json({ error: "bad id" }, { status: 400 });
  let body: { status?: unknown; decision_note?: unknown } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const to = String(body.status ?? "") as RequestStatus;
  if (!STATUSES.includes(to)) return NextResponse.json({ error: "bad status" }, { status: 400 });
  const note = typeof body.decision_note === "string" ? body.decision_note.trim().slice(0, 2000) || null : null;
  try {
    const updated = await setRequestStatus(rid, to, note, who);
    await logActivity({
      action: "request.decide",
      entityType: "change_request",
      entityId: rid,
      entityLabel: updated.title,
      url: `/requests/${rid}`,
      summary: `Заявка „${updated.title}": ${STATUS_LABEL[to]}`,
      status: to,
      metadata: { decision_note: note },
    });
    return NextResponse.json({ ok: true, request: updated });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 409 });
  }
}
