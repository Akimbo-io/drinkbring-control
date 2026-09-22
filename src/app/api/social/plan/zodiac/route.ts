/**
 * GET / PUT /api/social/plan/zodiac — the per-sign flavour notes the week-2
 * gift posts are written from.
 *
 * Aleksandra (the client's side) supplies the real list; until it lands the
 * built-in defaults apply. Stored as app_settings.zodiac_notes:
 * { libra: "...", scorpio: "...", ... } — only the signs she has written are
 * stored, the rest keep the default.
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { getSetting, setSetting } from "@/lib/app-settings";
import { ZODIAC, ZODIAC_DEFAULT_NOTES, type ZodiacKey } from "@/lib/social-plan-template";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KEYS = new Set<string>(ZODIAC.map((z) => z.key));

export async function GET() {
  if (!(await getAuthUser())) return unauthorized();
  const stored = (await getSetting<Partial<Record<ZodiacKey, string>>>("zodiac_notes")) ?? {};
  return NextResponse.json({ stored, defaults: ZODIAC_DEFAULT_NOTES });
}

export async function PUT(req: Request) {
  const user = await getAuthUser();
  if (!user) return unauthorized();
  let body: { notes?: unknown };
  try {
    body = (await req.json()) as { notes?: unknown };
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  if (!body.notes || typeof body.notes !== "object" || Array.isArray(body.notes)) {
    return NextResponse.json({ error: "notes: { знак: текст } required" }, { status: 400 });
  }
  const clean: Partial<Record<ZodiacKey, string>> = {};
  for (const [k, v] of Object.entries(body.notes as Record<string, unknown>)) {
    if (!KEYS.has(k)) return NextResponse.json({ error: `непознат знак: ${k}` }, { status: 422 });
    if (typeof v !== "string" || v.length > 1000) return NextResponse.json({ error: `текстът за ${k} е невалиден` }, { status: 422 });
    if (v.trim()) clean[k as ZodiacKey] = v.trim();
  }
  const res = await setSetting("zodiac_notes", clean, user.id);
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 500 });
  return NextResponse.json({ ok: true, stored: clean });
}
