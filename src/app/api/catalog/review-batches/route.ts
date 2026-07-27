/**
 * POST /api/catalog/review-batches
 *
 * Save the operator's current /catalog/review working state as a batch Frina can
 * open later from /catalog/queue („Запази за Фрина"). The whole ReviewState blob
 * is stored as-is (db/052); nothing is pushed to CloudCart here — this is the
 * hand-off, not the approval.
 *
 * Body: { title, note?, state }  →  { ok, id }
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { createReviewBatch } from "@/lib/review-batches";
import { logActivity } from "@/lib/activity-log";
import type { ReviewState } from "@/lib/sheet-review-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Body = { title?: string; note?: string | null; state?: ReviewState };

export async function POST(req: Request) {
  const user = await getAuthUser();
  if (!user) return unauthorized();

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const state = body.state;
  if (!state || !Array.isArray(state.rows) || state.rows.length === 0) {
    return NextResponse.json({ error: "Няма продукти за запазване." }, { status: 400 });
  }

  const title = (body.title ?? "").trim() || state.fileName || "Партида за одобрение";
  const note = (body.note ?? "")?.toString().trim() || null;

  const id = await createReviewBatch({
    title,
    fileName: state.fileName ?? null,
    note,
    state,
    createdBy: user.id,
  });
  if (!id) {
    return NextResponse.json({ error: "Запазването се провали." }, { status: 500 });
  }

  await logActivity({
    action: "catalog.upload",
    entityType: "review_batch",
    entityId: id,
    entityLabel: title,
    summary: `Запази ${state.rows.length} продукта за одобрение от Фрина`,
    status: "done",
    metadata: { total: state.rows.length },
  });

  return NextResponse.json({ ok: true, id });
}
