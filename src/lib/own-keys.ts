/**
 * Own keys: the keys an owner typed in Настройки → Връзки (db/060), encrypted.
 *
 * AES-256-GCM. The secret is derived from SUPABASE_SERVICE_ROLE_KEY, a server
 * setting that is not in the database, so a copy of the database is useless
 * without the server. The service name is part of the seal: a row copied onto
 * another service does not open. If that server setting is ever replaced, the
 * saved keys cannot be opened any more: the server keys are used and the page
 * says the key must be typed again.
 *
 * Nothing here ever returns a key to a screen or a log. Only service-keys.ts
 * may call openKey() results onward.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

const VERSION = "v1";

function secret(): Buffer | null {
  const base = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base) return null;
  return Buffer.from(hkdfSync("sha256", base, "drinkbring-control", "service_keys v1", 32));
}

export function sealKey(service: string, key: string): string | null {
  const s = secret();
  if (!s) return null;
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", s, iv);
  c.setAAD(Buffer.from(service));
  const data = Buffer.concat([c.update(key, "utf8"), c.final()]);
  return `${VERSION}:${Buffer.concat([iv, c.getAuthTag(), data]).toString("base64")}`;
}

/** The key, or null when it cannot be opened (other server secret, damaged, moved). */
export function openKey(service: string, sealed: string): string | null {
  const s = secret();
  const [version, b64] = sealed.split(":");
  if (!s || version !== VERSION || !b64) return null;
  try {
    const raw = Buffer.from(b64, "base64");
    const d = createDecipheriv("aes-256-gcm", s, raw.subarray(0, 12));
    d.setAAD(Buffer.from(service));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8") || null;
  } catch {
    return null;
  }
}

export type OwnKey = {
  /** null = saved, but it cannot be opened with this server's secret. */
  key: string | null;
  last4: string | null;
  updatedAt: string | null;
  extra: Record<string, unknown>;
};

type Row = { service?: string; cipher?: string | null; last4?: string | null; extra?: Record<string, unknown> | null; updated_at?: string | null };

// Read once and kept for a short while: a catalog sync asks for the shop key hundreds
// of times. Every part of the app has its own copy, so a new key is used within TTL_MS.
const TTL_MS = 45_000;
const RETRY_MS = 10_000;
let kept: { map: Map<string, OwnKey>; ready: boolean; until: number } | null = null;
let reading: Promise<void> | null = null;

export function forgetOwnKeys(): void {
  kept = null;
}

async function read(): Promise<void> {
  const sb = getSupabaseAdminClient();
  if (!sb) {
    kept = { map: new Map(), ready: false, until: 0 };
    return;
  }
  const { data, error } = await sb.from("service_keys").select("service, cipher, last4, extra, updated_at");
  if (error) {
    // No table yet (db/060 not run) or a database hiccup: keep what we know, else the server keys.
    kept = { map: kept?.map ?? new Map(), ready: false, until: Date.now() + RETRY_MS };
    return;
  }
  const map = new Map<string, OwnKey>();
  for (const r of (data ?? []) as Row[]) {
    if (!r.service || !r.cipher) continue;
    map.set(r.service, {
      key: openKey(r.service, r.cipher),
      last4: r.last4 ?? null,
      updatedAt: r.updated_at ?? null,
      extra: r.extra ?? {},
    });
  }
  kept = { map, ready: true, until: Date.now() + TTL_MS };
}

async function current() {
  if (!kept || kept.until < Date.now()) {
    reading ??= read().finally(() => {
      reading = null;
    });
    await reading;
  }
  return kept ?? { map: new Map<string, OwnKey>(), ready: false, until: 0 };
}

/** The owner's own key for a service, or null when there is none. */
export async function ownKey(service: string): Promise<OwnKey | null> {
  return (await current()).map.get(service) ?? null;
}

/** False while db/060 has not been run (nothing can be saved then). */
export async function ownKeysReady(): Promise<boolean> {
  return (await current()).ready;
}

export async function saveOwnKey(
  service: string,
  key: string,
  extra: Record<string, unknown>,
  userId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const cipher = sealKey(service, key);
  return write({ service, cipher, last4: key.slice(-4), extra, updated_by: userId }, cipher !== null);
}

/** Back to the server key. The row stays; only the sealed key is emptied. */
export async function clearOwnKey(service: string, userId: string) {
  return write({ service, cipher: null, last4: null, extra: {}, updated_by: userId }, true);
}

async function write(row: Record<string, unknown>, sealed: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  const sb = getSupabaseAdminClient();
  if (!sb || !sealed) return { ok: false, error: "Сървърът не е настроен да пази ключове." };
  const { error } = await sb.from("service_keys").upsert(row as never, { onConflict: "service" });
  if (error) {
    console.error("service_keys write failed:", error.code, error.message);
    return { ok: false, error: "Ключът не се записа. Ако се повтаря, трябва да се пусне файлът db/060." };
  }
  forgetOwnKeys();
  return { ok: true };
}
