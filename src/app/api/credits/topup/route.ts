/**
 * POST /api/credits/topup — owner-only manual refill.
 *
 * Body: { credits: number, note?: string }. The credits_topup() RPC also
 * enforces the owner role server-side, so this route's isOwner() check is the
 * fast clean-403 path, not the only guard.
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized, isOwner, forbidden } from "@/lib/auth";
import { topUpCredits } from "@/lib/credits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  if (!(await isOwner())) return forbidden();

  let body: { credits?: number; note?: string };
  try {
    body = (await req.json()) as { credits?: number; note?: string };
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const credits = Math.round(Number(body.credits));
  if (!Number.isFinite(credits) || credits <= 0) {
    return NextResponse.json({ error: "Сумата трябва да е положително число." }, { status: 400 });
  }
  if (credits > 10_000_000) {
    return NextResponse.json({ error: "Прекалено голяма сума за едно зареждане." }, { status: 400 });
  }
  const note = body.note ? String(body.note).slice(0, 200) : null;

  const res = await topUpCredits(credits, note);
  if (!res.ok) {
    return NextResponse.json({ error: res.error ?? "Неуспешно зареждане." }, { status: 500 });
  }
  return NextResponse.json({ ok: true, balance: res.balance });
}
