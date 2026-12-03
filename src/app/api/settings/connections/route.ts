/**
 * Настройки → Връзки: an owner's own key for an outside service. OWNER ONLY.
 *
 * POST   { service, key, from? } → asks the service whether it accepts the key,
 *        and saves it (encrypted) only then. A wrong key changes nothing.
 * DELETE { service }             → back to the key in the server settings.
 *
 * A key never leaves the server again: not in an answer, not in the Дневник.
 */
import { NextResponse } from "next/server";
import { getCurrentProfile, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { checkKey } from "@/lib/connections";
import { CONNECTIONS } from "@/lib/connections-info";
import { clearOwnKey, saveOwnKey } from "@/lib/own-keys";
import { isService, type Service } from "@/lib/service-keys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const nameOf = (s: Service) => CONNECTIONS.find((c) => c.id === s)?.name ?? s;

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

/** The active owner, or the answer to send back instead. */
async function requireOwner() {
  const profile = await getCurrentProfile();
  if (!profile) return { stop: unauthorized() };
  if (!(profile.role === "owner" && profile.active)) {
    return { stop: fail("Само собственик може да сменя ключове.", 403) };
  }
  return { profile };
}

async function readBody(req: Request): Promise<Record<string, unknown>> {
  const b = (await req.json().catch(() => null)) as unknown;
  return b && typeof b === "object" ? (b as Record<string, unknown>) : {};
}

export async function POST(req: Request) {
  const { profile, stop } = await requireOwner();
  if (stop) return stop;

  const body = await readBody(req);
  if (!isService(body.service)) return fail("Непозната услуга.", 400);
  const service = body.service;
  const key = typeof body.key === "string" ? body.key.trim() : "";
  // Printable Latin characters only: anything else is a copy mistake and cannot be sent.
  if (!/^[\x21-\x7e]{8,512}$/.test(key)) {
    return fail("Това не прилича на ключ. Копирай го целия, без интервали и нови редове.", 400);
  }
  const extra: Record<string, unknown> = {};
  if (CONNECTIONS.find((c) => c.id === service)?.needsSender) {
    const from = typeof body.from === "string" ? body.from.trim() : "";
    if (!/^[^<>\r\n]*<?[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>?$/.test(from) || from.length > 200) {
      return fail("Напиши имейла на подателя, например: DrinkBring <news@drinkbring.com>", 400);
    }
    extra.from = from;
  }

  const check = await checkKey(service, key);
  if (check.result === "rejected") {
    return fail(`${nameOf(service)} не прие този ключ. Нищо не е сменено.`, 422);
  }
  if (check.result === "unreachable") {
    return fail(`Не успях да проверя ключа: ${nameOf(service)} не отговаря. Нищо не е сменено, опитай пак след малко.`, 503);
  }

  const saved = await saveOwnKey(service, key, extra, profile.userId);
  if (!saved.ok) return fail(saved.error, 500);
  await logActivity({
    action: "settings.connection",
    entityType: "setting",
    entityLabel: nameOf(service),
    status: "updated",
    summary: `Сложи нов ключ за ${nameOf(service)}`,
  });
  return NextResponse.json({ ok: true, detail: check.detail, attention: check.result === "attention" });
}

export async function DELETE(req: Request) {
  const { profile, stop } = await requireOwner();
  if (stop) return stop;

  const body = await readBody(req);
  if (!isService(body.service)) return fail("Непозната услуга.", 400);
  const cleared = await clearOwnKey(body.service, profile.userId);
  if (!cleared.ok) return fail(cleared.error, 500);
  await logActivity({
    action: "settings.connection",
    entityType: "setting",
    entityLabel: nameOf(body.service),
    status: "disabled",
    summary: `Върна ключа от сървъра за ${nameOf(body.service)}`,
  });
  return NextResponse.json({ ok: true });
}
