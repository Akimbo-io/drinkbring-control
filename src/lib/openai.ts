import { acceptedIf2xx, checkCall, type KeyCheck } from "@/lib/key-check";

/** The only way to api.openai.com. Callers pass the key they got from serviceKey("openai"). */
export async function openaiPost(
  key: string,
  path: "images/generations" | "images/edits" | "chat/completions",
  body: FormData | Record<string, unknown>,
): Promise<Response> {
  const form = body instanceof FormData;
  return fetch(`https://api.openai.com/v1/${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      ...(form ? {} : { "Content-Type": "application/json" }),
    },
    body: form ? body : JSON.stringify(body),
  });
}

/** Free: lists models. An account without credit still answers "accepted". */
export function checkOpenaiKey(key: string): Promise<KeyCheck> {
  return checkCall(
    (signal) => fetch("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${key}` }, signal }),
    acceptedIf2xx,
  );
}
