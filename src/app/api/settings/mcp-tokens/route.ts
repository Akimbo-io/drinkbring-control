/**
 * GET/POST /api/settings/mcp-tokens — personal Claude links (Настройки → Връзка с Claude).
 *
 * GET  → { tokens } (no hashes, no secrets). OWNER ONLY.
 * POST → { userId, label? } creates a link that acts as that member. OWNER ONLY.
 *        Answers { token, url, record } ONCE: only the sha256 is stored, so the
 *        plain link can never be shown again (src/lib/mcp/token-core.ts).
 *
 * Stored in app_settings (no migration). Logged in the Дневник without the secret.
 */
import { NextResponse } from "next/server";
import { getCurrentProfile, unauthorized, forbidden } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { getMembers } from "@/lib/members";
import { createMcpToken, listMcpTokens } from "@/lib/mcp/token-store";
import { cleanLabel, connectorUrl } from "@/lib/mcp/token-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function requireOwner() {
  const profile = await getCurrentProfile();
  if (!profile) return { error: unauthorized() } as const;
  if (!(profile.role === "owner" && profile.active)) {
    return {
      error: NextResponse.json(
        { error: "forbidden", message: "Само собственик може да управлява връзките с Claude." },
        { status: 403 },
      ),
    } as const;
  }
  return { profile } as const;
}

export async function GET() {
  const gate = await requireOwner();
  if ("error" in gate) return gate.error;
  return NextResponse.json({ tokens: await listMcpTokens() });
}

export async function POST(req: Request) {
  const gate = await requireOwner();
  if ("error" in gate) return gate.error;

  let body: { userId?: unknown; label?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const userId = typeof body.userId === "string" ? body.userId : "";
  const member = (await getMembers()).find((m) => m.userId === userId);
  if (!member) return NextResponse.json({ error: "Избери човек от екипа." }, { status: 400 });
  if (!member.active) {
    return NextResponse.json({ error: "Достъпът на този човек е спрян. Първо го активирай в Екип." }, { status: 400 });
  }
  const label = cleanLabel(body.label) ?? cleanLabel(member.displayName) ?? cleanLabel(member.email);
  if (!label) return NextResponse.json({ error: "Напиши име за връзката." }, { status: 400 });

  try {
    const { token, record } = await createMcpToken({
      label,
      ownerUserId: member.userId,
      ownerEmail: member.email,
      createdBy: gate.profile.userId,
    });
    await logActivity({
      action: "settings.mcp_token.create",
      entityType: "setting",
      entityId: record.id,
      entityLabel: `Връзка с Claude: ${label}`,
      summary: `Нова връзка с Claude за ${label}`,
      status: "created",
      metadata: { token_id: record.id, for_user: member.userId },
    });
    const { hash: _hash, ...view } = record;
    void _hash;
    return NextResponse.json(
      { token, url: connectorUrl(new URL(req.url).origin, token), record: { ...view, lastUsedAt: null } },
      { status: 201 },
    );
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "Създаването не успя." }, { status: 500 });
  }
}
