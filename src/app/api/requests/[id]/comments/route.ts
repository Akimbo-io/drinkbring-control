/**
 * POST /api/requests/[id]/comments — a reply in the request's thread, by the
 * requester, any member, or the Anchor team (flagged is_anchor).
 */
import { NextRequest, NextResponse } from "next/server";
import { unauthorized } from "@/lib/auth";
import { addComment, getRequester } from "@/lib/change-requests";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const who = await getRequester();
  if (!who) return unauthorized();
  const { id } = await ctx.params;
  const rid = Number(id);
  if (!Number.isFinite(rid)) return NextResponse.json({ error: "bad id" }, { status: 400 });
  let body: { body?: unknown } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const text = String(body.body ?? "").trim();
  if (text.length < 2) return NextResponse.json({ error: "напиши нещо" }, { status: 422 });
  if (text.length > 4000) return NextResponse.json({ error: "твърде дълго (до 4000 знака)" }, { status: 422 });
  try {
    const comment = await addComment(rid, text.slice(0, 4000), who);
    return NextResponse.json({ ok: true, comment }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
