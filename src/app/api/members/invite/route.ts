/**
 * POST /api/members/invite — owner-only.
 *
 * Creates a worker (or another owner) with a temporary password the owner
 * shares directly; the new member can sign in immediately and change it later.
 * No email round-trip. Gated: only an active owner may call this.
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized, getCurrentProfile, forbidden } from "@/lib/auth";
import { createMember, type MemberRole } from "@/lib/members";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type InviteBody = {
  email?: string;
  password?: string;
  display_name?: string;
  role?: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  const me = await getCurrentProfile();
  if (me?.role !== "owner" || !me.active) return forbidden();

  let body: InviteBody;
  try {
    body = (await req.json()) as InviteBody;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const email = (body.email ?? "").trim().toLowerCase();
  const password = body.password ?? "";
  const displayName = (body.display_name ?? "").trim();
  const role: MemberRole = body.role === "owner" ? "owner" : "worker";

  if (!EMAIL_RE.test(email)) {
    return NextResponse.json({ error: "Въведи валиден имейл адрес." }, { status: 400 });
  }
  if (password.length < MIN_PASSWORD) {
    return NextResponse.json(
      { error: `Паролата трябва да е поне ${MIN_PASSWORD} знака.` },
      { status: 400 },
    );
  }
  if (displayName.length === 0 || displayName.length > 80) {
    return NextResponse.json({ error: "Въведи име (до 80 знака)." }, { status: 400 });
  }

  const result = await createMember({ email, password, displayName, role });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  await logActivity({
    action: "member.invite",
    entityType: "member",
    entityId: result.userId,
    entityLabel: displayName,
    summary: `Добавен ${role === "owner" ? "собственик" : "работник"}: ${email}`,
    status: "invited",
    metadata: { email, role },
  });

  return NextResponse.json({ ok: true, user_id: result.userId });
}
