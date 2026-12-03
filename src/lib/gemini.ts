/** The only way to Google Gemini. Null when no key is set. */
import { serviceKey } from "@/lib/service-keys";

export async function geminiGenerate(
  model: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Response | null> {
  const key = await serviceKey("gemini");
  if (!key) return null;
  return fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify(body),
  });
}
