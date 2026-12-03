/**
 * "Is this key accepted?" for one outside service. Each service's own file has a
 * check built on this; every check is a free call that changes nothing.
 *
 * Texts are Bulgarian and written by us. A service's raw answer is NEVER passed
 * on: SerpAPI sends back the key and the account email, OpenAI part of the key.
 */
export type KeyCheck =
  | { result: "ok"; detail: string }
  /** The key works, but something needs a person (no credit, no channels). */
  | { result: "attention"; detail: string }
  | { result: "rejected"; detail: string }
  /** No answer or a server error: says nothing about the key. */
  | { result: "unreachable"; detail: string };

const TIMEOUT_MS = 8000;

export const REJECTED = "Ключът не е приет.";
export const ACCEPTED_NO_BALANCE = "Ключът е приет. Кредитът не се вижда оттук.";

/** Run one check call. Network trouble, 429 and 5xx become "unreachable". */
export async function checkCall(
  call: (signal: AbortSignal) => Promise<Response>,
  read: (res: Response) => Promise<KeyCheck>,
): Promise<KeyCheck> {
  try {
    const res = await call(AbortSignal.timeout(TIMEOUT_MS));
    if (res.status === 429 || res.status >= 500) {
      return { result: "unreachable", detail: `Услугата не отговаря нормално (код ${res.status}).` };
    }
    return await read(res);
  } catch {
    return { result: "unreachable", detail: "Услугата не отговаря в момента." };
  }
}

/** The common case: any 2xx means accepted, anything else (4xx) means rejected. */
export async function acceptedIf2xx(res: Response): Promise<KeyCheck> {
  return res.ok ? { result: "ok", detail: ACCEPTED_NO_BALANCE } : { result: "rejected", detail: REJECTED };
}
