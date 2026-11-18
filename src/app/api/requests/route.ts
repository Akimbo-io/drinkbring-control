/**
 * POST /api/requests — a member files a change request from any screen.
 * Body: { kind, title, body, page_path?, page_title?, screenshot_url?, priority? }
 * Anyone logged in may file one; Anchor reviews it before anything is built.
 */
import { NextRequest, NextResponse } from "next/server";
import { unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { createRequest, getRequester, KIND_LABEL, notifyAnchor, saveTranscript, transcribeVoice, validateNewRequest } from "@/lib/change-requests";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const who = await getRequester();
  if (!who) return unauthorized();
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const v = validateNewRequest(raw);
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 422 });
  try {
    const created = await createRequest(v.value, who);
    if (created.voice_url) {
      const t = await transcribeVoice(created.voice_url);
      if (t) { await saveTranscript("change_requests", created.id, t); created.voice_transcript = t; }
    }
    await logActivity({
      action: "request.new",
      entityType: "change_request",
      entityId: created.id,
      entityLabel: created.title,
      url: `/requests/${created.id}`,
      summary: `${KIND_LABEL[created.kind]}: ${created.title}`,
      status: "new",
      metadata: { page_path: created.page_path, priority: created.priority },
    });
    await notifyAnchor(created, process.env.NEXT_PUBLIC_APP_URL);
    return NextResponse.json({ ok: true, request: created }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
