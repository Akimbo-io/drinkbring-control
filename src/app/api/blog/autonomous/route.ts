/**
 * GET/POST /api/blog/autonomous — read / flip the fully-autonomous blog flag.
 *
 * GET  → { enabled, publishLive } for anyone logged in.
 * POST → { enabled: boolean }. OWNER ONLY — flipping autonomous publishing is a
 *        powerful action, so a worker can never turn it on. Persists to
 *        app_settings.blog_autonomous and records it in the Дневник.
 *
 * Turning this ON only starts the loop; real publishing still requires
 * BLOG_PUBLISH_ENABLED=true (env). Until then the loop simulates — nothing live.
 */
import { NextResponse } from "next/server";
import { getAuthUser, getCurrentProfile, unauthorized, forbidden } from "@/lib/auth";
import { isAutonomousBlogEnabled, setAutonomousBlog } from "@/lib/app-settings";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function state(enabled: boolean) {
  return { enabled, publishLive: process.env.BLOG_PUBLISH_ENABLED === "true" };
}

export async function GET() {
  if (!(await getAuthUser())) return unauthorized();
  return NextResponse.json(state(await isAutonomousBlogEnabled()));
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

  const res = await setAutonomousBlog(body.enabled, profile.userId);
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 500 });

  await logActivity({
    action: "blog.autonomous",
    entityType: "setting",
    entityLabel: "Автономен режим",
    status: body.enabled ? "enabled" : "disabled",
    summary: body.enabled
      ? "Включи автономен режим за блога"
      : "Изключи автономен режим за блога",
    metadata: { enabled: body.enabled },
  });

  return NextResponse.json(state(body.enabled));
}
