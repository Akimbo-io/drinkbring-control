/**
 * PATCH /api/settings/mcp-tokens/[id]  { revoked: true } — „Спри“ a Claude link.
 * OWNER ONLY. A revoke is a flag on the record (never a delete); the link answers
 * 401 from the next request on. There is no un-revoke: make a new link instead.
 */
import { NextResponse } from "next/server";
import { getCurrentProfile, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { revokeMcpToken } from "@/lib/mcp/token-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const profile = await getCurrentProfile();
  if (!profile) return unauthorized();
  if (!(profile.role === "owner" && profile.active)) {
    return NextResponse.json(
      { error: "forbidden", message: "Само собственик може да спира връзките с Claude." },
      { status: 403 },
    );
  }
  const { id } = await ctx.params;
  let body: { revoked?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  if (body.revoked !== true) {
    return NextResponse.json({ error: "Поддържа се само спиране (revoked: true)." }, { status: 400 });
  }
  try {
    const rec = await revokeMcpToken(id, profile.userId);
    if (!rec) return NextResponse.json({ error: "Няма такава връзка." }, { status: 404 });
    await logActivity({
      action: "settings.mcp_token.revoke",
      entityType: "setting",
      entityId: rec.id,
      entityLabel: `Връзка с Claude: ${rec.label}`,
      summary: `Спряна връзка с Claude за ${rec.label}`,
      status: "updated",
      metadata: { token_id: rec.id, for_user: rec.ownerUserId },
    });
    return NextResponse.json({ ok: true, id: rec.id, revokedAt: rec.revokedAt });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "Спирането не успя." }, { status: 500 });
  }
}
