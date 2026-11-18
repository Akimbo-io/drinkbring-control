/**
 * PATCH  /api/catalog/review-batches/[id] — save progress (Frina's edits/pushes).
 * DELETE /api/catalog/review-batches/[id] — remove a finished/mistaken batch.
 *
 * The review screen re-saves the whole ReviewState on every change (same as the
 * sessionStorage copy it replaces), so a reopened batch restores exactly where
 * it was left — including which rows are already created in the shop.
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { updateReviewBatchState, deleteReviewBatch } from "@/lib/review-batches";
import type { ReviewState } from "@/lib/sheet-review-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getAuthUser())) return unauthorized();
  const { id } = await ctx.params;

  let body: { state?: ReviewState };
  try {
    body = (await req.json()) as { state?: ReviewState };
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  if (!body.state || !Array.isArray(body.state.rows)) {
    return NextResponse.json({ error: "Липсва състояние." }, { status: 400 });
  }

  const ok = await updateReviewBatchState(id, body.state);
  if (!ok) return NextResponse.json({ error: "Записът се провали." }, { status: 500 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getAuthUser())) return unauthorized();
  const { id } = await ctx.params;
  const ok = await deleteReviewBatch(id);
  if (!ok) return NextResponse.json({ error: "Изтриването се провали." }, { status: 500 });
  return NextResponse.json({ ok: true });
}
