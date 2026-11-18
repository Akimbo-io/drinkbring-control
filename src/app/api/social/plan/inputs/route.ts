/**
 * POST /api/social/plan/inputs
 *   { month: "YYYY-MM", offers?: [{bottles, price}], week4_note?: string,
 *     zodiac?: { key: "libra", text: string } }
 *
 * Saves what the monthly calendar waits for from DrinkBring: the week 3
 * double offers (bottles + price), the week 4 note, and the description of
 * a zodiac sign (kept per sign, so it is written once and reused every year).
 * Stored in app_settings; nothing is generated or published here. The next
 * "Нов план" uses the saved values.
 */
import { NextRequest, NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { getSetting, setSetting } from "@/lib/app-settings";
import { monthInputsKey, normalizeMonthInputs, ZODIAC, zodiacSettingKey, type ZodiacTexts } from "@/lib/social-calendar";
import { parseMonth } from "@/lib/social-plan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const user = await getAuthUser();
  if (!user) return unauthorized();
  let body: { month?: unknown; offers?: unknown; week4_note?: unknown; zodiac?: unknown } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const month = parseMonth(body.month);
  if (!month) return NextResponse.json({ error: "month (YYYY-MM) is required" }, { status: 400 });

  if (body.offers !== undefined || body.week4_note !== undefined) {
    const prev = normalizeMonthInputs(await getSetting(monthInputsKey(month)));
    const next = normalizeMonthInputs({
      offers: body.offers !== undefined ? body.offers : prev.offers,
      week4_note: body.week4_note !== undefined ? body.week4_note : prev.week4_note,
    });
    const r = await setSetting(monthInputsKey(month), next, user.id);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 500 });
  }

  if (body.zodiac && typeof body.zodiac === "object") {
    const z = body.zodiac as { key?: unknown; text?: unknown };
    const key = String(z.key ?? "");
    if (!ZODIAC.some((s) => s.key === key)) return NextResponse.json({ error: "unknown zodiac sign" }, { status: 400 });
    const texts = (await getSetting<ZodiacTexts>(zodiacSettingKey)) ?? {};
    texts[key] = String(z.text ?? "").trim().slice(0, 3000);
    const r = await setSetting(zodiacSettingKey, texts, user.id);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
