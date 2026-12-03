/** The only way to Resend (email). Does nothing when no key is set. */
import { serviceKey } from "@/lib/service-keys";

export async function sendEmail(mail: { from: string; to: string[]; subject: string; html: string }): Promise<void> {
  const key = await serviceKey("resend");
  if (!key) return;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(mail),
  });
  if (!res.ok) console.error(`email not sent: Resend HTTP ${res.status}`);
}
