/**
 * PATCH /api/members/[userId] — owner-only.
 *
 * Change a member's role (owner ⇄ worker) and/or active flag. Two guardrails
 * against locking everyone out:
 *   - you cannot change your own role or deactivate yourself
 *   - the last active owner cannot be demoted or deactivated
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized, getCurrentProfile, forbidden } from "@/lib/auth";
import { getMembers, updateMember, type MemberRole } from "@/lib/members";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PatchBody = { role?: string; active?: boolean };

export async function PATCH(req: Request, ctx: { params: Promise<{ userId: string }> }) {
  if (!(await getAuthUser())) return unauthorized();
  const me = await getCurrentProfile();
  if (me?.role !== "owner" || !me.active) return forbidden();

  const { userId } = await ctx.params;

  let body: PatchBody;
  try {
    body = (await req.json()) as PatchBody;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const role: MemberRole | undefined =
    body.role === "owner" ? "owner" : body.role === "worker" ? "worker" : undefined;
  const active = typeof body.active === "boolean" ? body.active : undefined;
  if (role === undefined && active === undefined) {
    return NextResponse.json({ error: "Нищо за промяна." }, { status: 400 });
  }

  if (userId === me.userId) {
    return NextResponse.json(
      { error: "Не можеш да промениш собствената си роля или достъп." },
      { status: 400 },
    );
  }

  // Lock-out guard: never let the change leave zero active owners.
  const members = await getMembers();
  const target = members.find((m) => m.userId === userId);
  if (!target) {
    return NextResponse.json({ error: "Членът не е намерен." }, { status: 404 });
  }
  const demotingOwner =
    target.role === "owner" && ((role && role !== "owner") || active === false);
  if (demotingOwner) {
    const otherActiveOwners = members.filter(
      (m) => m.role === "owner" && m.active && m.userId !== userId,
    ).length;
    if (otherActiveOwners === 0) {
      return NextResponse.json(
        { error: "Трябва да остане поне един активен собственик." },
        { status: 400 },
      );
    }
  }

  const result = await updateMember(userId, { role, active });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  const parts: string[] = [];
  if (role) parts.push(`роля → ${role === "owner" ? "собственик" : "работник"}`);
  if (active !== undefined) parts.push(active ? "активиран" : "деактивиран");

  await logActivity({
    action: "member.update",
    entityType: "member",
    entityId: userId,
    entityLabel: target.displayName ?? target.email,
    summary: `${target.displayName ?? target.email ?? "Член"}: ${parts.join(", ")}`,
    status: "updated",
    metadata: { role, active },
  });

  return NextResponse.json({ ok: true });
}
