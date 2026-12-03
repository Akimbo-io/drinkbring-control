/** The only way to Resend (email). Does nothing when no key or no sender is set. */
import { checkCall, REJECTED, type KeyCheck } from "@/lib/key-check";
import { ownKey } from "@/lib/own-keys";
import { serviceKey } from "@/lib/service-keys";

const BASE = "https://api.resend.com";

/** An own Resend account has its own verified domain, so its sender is saved next to the key. */
export async function emailSender(): Promise<string | null> {
  const own = await ownKey("resend");
  if (own?.key) return typeof own.extra.from === "string" && own.extra.from ? own.extra.from : null;
  return process.env.REQUESTS_FROM?.trim() || process.env.DIGEST_FROM?.trim() || null;
}

export async function sendEmail(mail: { to: string[]; subject: string; html: string }): Promise<void> {
  const key = await serviceKey("resend");
  const from = await emailSender();
  if (!key || !from) return;
  const res = await fetch(`${BASE}/emails`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, ...mail }),
  });
  if (!res.ok) console.error(`email not sent: Resend HTTP ${res.status}`);
}

/** Free: lists the domains. A key that may only send is refused there by name, and is fine. */
export function checkResendKey(key: string): Promise<KeyCheck> {
  return checkCall(
    (signal) => fetch(`${BASE}/domains`, { headers: { Authorization: `Bearer ${key}` }, signal }),
    async (res) => {
      if (res.ok) return { result: "ok", detail: "Ключът е приет." };
      const d = (await res.json().catch(() => ({}))) as { name?: string };
      return d.name === "restricted_api_key"
        ? { result: "ok", detail: "Ключът е приет (само за изпращане)." }
        : { result: "rejected", detail: REJECTED };
    },
  );
}
