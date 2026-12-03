/** The only way to Google Gemini. Null when no key is set. */
import { acceptedIf2xx, checkCall, type KeyCheck } from "@/lib/key-check";
import { serviceKey } from "@/lib/service-keys";

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export async function geminiGenerate(
  model: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Response | null> {
  const key = await serviceKey("gemini");
  if (!key) return null;
  return fetch(`${BASE}/${model}:generateContent?key=${key}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify(body),
  });
}

/** Free: lists one model. The address carries the key: never log it. */
export function checkGeminiKey(key: string): Promise<KeyCheck> {
  return checkCall((signal) => fetch(`${BASE}?pageSize=1&key=${encodeURIComponent(key)}`, { signal }), acceptedIf2xx);
}
