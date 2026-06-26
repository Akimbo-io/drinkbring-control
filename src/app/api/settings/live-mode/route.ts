/**
 * GET/POST /api/settings/live-mode — read / flip the master test↔live switch.
 *
 * GET  → { enabled } for anyone logged in (the badge is shown to the whole team).
 * POST → { enabled: boolean }. OWNER ONLY — going live un-gates real writes to
 *        the shop (blog, social, AND product price pushes), so a worker can never
 *        flip it. Persists to app_settings.live_mode (db/042) and records it in
 *        the Дневник.
 *
 * The switch writes nothing to the shop by itself; it only decides whether the
 * NEXT approved action (a publish click, a price approval) is real or simulated.
 */
import { NextResponse } from "next/server";
import { getAuthUser, getCurrentProfile, unauthorized, forbidden } from "@/lib/auth";
import { isLiveMode, setLiveMode } from "@/lib/app-settings";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await getAuthUser())) return unauthorized();
  return NextResponse.json({ enabled: await isLiveMode() });
}

export async function POST(req: Request) {
  const profile = await getCurrentProfile();
  if (!profile) return unauthorized();
  if (!(profile.role === "owner" && profile.active)) return forbidden();

  let body: { enabled?: boolean };
  try {
    body = (await req.json()) as { enabled?: boolean };
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  if (typeof body.enabled !== "boolean") {
    return NextResponse.json({ error: "enabled:boolean required" }, { status: 400 });
  }

  const res = await setLiveMode(body.enabled, profile.userId);
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 500 });

  await logActivity({
    action: "settings.live_mode",
    entityType: "setting",
    entityLabel: "Режим на таблото",
    status: body.enabled ? "enabled" : "disabled",
    mode: body.enabled ? "на живо" : "проба",
    summary: body.enabled
      ? "Включи режим НА ЖИВО — одобренията вече променят магазина"
      : "Върна таблото в тренировъчен режим — одобренията само се симулират",
    metadata: { enabled: body.enabled },
  });

  return NextResponse.json({ enabled: body.enabled });
}
