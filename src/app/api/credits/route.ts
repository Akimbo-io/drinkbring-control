/**
 * GET /api/credits — current shared balance (for the sidebar badge / client polls).
 *
 * Read-only, any logged-in user. Returns { balance } where balance is null when
 * credits aren't configured yet (pre-migration) so the UI can hide the badge.
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { getCreditBalance } from "@/lib/credits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await getAuthUser())) return unauthorized();
  const balance = await getCreditBalance();
  return NextResponse.json({ balance });
}
