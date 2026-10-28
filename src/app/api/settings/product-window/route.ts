/**
 * GET/POST /api/settings/product-window — how far back the bots look.
 *
 * GET  → { months } for anyone logged in.
 * POST → { months: number }. OWNER ONLY. Clamped to 12..36 (36 = 3 years is
 *        the cap the owner asked for). Persists to app_settings.product_window
 *        (db/040 key/value table, no migration) and records it in the Дневник.
 *
 * Changes nothing in the shop: it only decides which products the automations
 * (competitor matching, price suggestions, AI descriptions, blog/social picks)
 * process from their next run on. See src/lib/product-window.ts.
 */
import { NextResponse } from "next/server";
import { getAuthUser, getCurrentProfile, unauthorized, forbidden } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import {
  getProductWindowMonths,
  setProductWindowMonths,
} from "@/lib/product-window-settings";
import { MAX_PRODUCT_WINDOW_MONTHS, MIN_PRODUCT_WINDOW_MONTHS } from "@/lib/product-window";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await getAuthUser())) return unauthorized();
  return NextResponse.json({ months: await getProductWindowMonths() });
}

export async function POST(req: Request) {
  const profile = await getCurrentProfile();
  if (!profile) return unauthorized();
  if (!(profile.role === "owner" && profile.active)) return forbidden();

  let body: { months?: unknown };
  try {
    body = (await req.json()) as { months?: unknown };
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const n = Number(body.months);
  if (
    !Number.isInteger(n) ||
    n < MIN_PRODUCT_WINDOW_MONTHS ||
    n > MAX_PRODUCT_WINDOW_MONTHS
  ) {
    return NextResponse.json(
      { error: `Избери между ${MIN_PRODUCT_WINDOW_MONTHS} и ${MAX_PRODUCT_WINDOW_MONTHS} месеца.` },
      { status: 400 },
    );
  }

  const before = await getProductWindowMonths();
  const res = await setProductWindowMonths(n, profile.userId);
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 500 });

  await logActivity({
    action: "settings.product_window",
    entityType: "setting",
    entityLabel: "Период за ботовете",
    status: "updated",
    summary: `Ботовете обработват продукти, променяни през последните ${res.months} месеца (преди: ${before}) или с наличност`,
    metadata: { months: res.months, before },
  });

  return NextResponse.json({ months: res.months });
}
