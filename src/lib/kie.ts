/**
 * kie.ai gpt4o-image: the only way to api.kie.ai. Submit a picture job, poll it,
 * or do both in one call (generateImage). Saving the result is in social-image.ts.
 */
import { checkCall, REJECTED, type KeyCheck } from "@/lib/key-check";
import { serviceKey } from "@/lib/service-keys";
import type { ImageGenResult } from "@/lib/social-image";

const KIE_HOST = "https://api.kie.ai/api/v1";
const KIE_BASE = `${KIE_HOST}/gpt4o-image`;
const NO_KEY = "KIE_API_KEY not configured";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// One poll every 5s. kie.ai gpt4o-image typically finishes in 30–90s.
const KIE_POLL_MS = 5000;

/** kie.ai gpt4o-image options. `size` is an aspect ratio ("1:1", "3:2", "2:3").
 *  Reference photos go in `refImageUrls` (several) or `refImageUrl` (one). */
export type KieImageOpts = { size?: string; refImageUrl?: string; refImageUrls?: string[] };

/** gpt4o-image accepts up to 5 reference images; we never send more than 4. */
const KIE_MAX_REFS = 4;

/** The deduped reference list sent as `filesUrl` (empty = text-only render). */
export function kieFiles(opts: KieImageOpts): string[] {
  const all = [...(opts.refImageUrls ?? []), ...(opts.refImageUrl ? [opts.refImageUrl] : [])];
  return all.filter((u, i) => Boolean(u) && all.indexOf(u) === i).slice(0, KIE_MAX_REFS);
}

/* ---------------------------------------------------------------------------
   Async kie job (submit + separate poll).

   gpt4o-image can run several minutes when kie is loaded — longer than any
   serverless request may stay open. These two split the job so the CLIENT can
   poll across many short requests: `submitKieJob` fires the job and returns its
   id immediately; `pollKieJob` reports done / still-running / failed on demand.
--------------------------------------------------------------------------- */

/** Submit a kie.ai image job; returns its taskId without waiting for the render. */
export async function submitKieJob(
  prompt: string,
  opts: KieImageOpts = {},
): Promise<{ taskId: string } | { error: string }> {
  const key = await serviceKey("kie");
  if (!key) return { error: NO_KEY };
  const payload: Record<string, unknown> = { size: opts.size ?? "3:2", nVariants: 1, prompt };
  const files = kieFiles(opts);
  if (files.length) payload.filesUrl = files;
  try {
    const res = await fetch(`${KIE_BASE}/generate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    // Read as text first: kie signals some failures with HTTP 200 + a non-200
    // `code` (and a human `msg`) in the body, so a bare "HTTP 200" hides the real
    // reason (rate limit, blocked IP, bad ref image…). Surface code+msg instead.
    const bodyText = await res.text();
    let json: { code?: number; msg?: string; data?: { taskId?: string } } = {};
    try {
      json = JSON.parse(bodyText);
    } catch {
      /* non-JSON error page — fall through to the reason below */
    }
    const taskId = json?.data?.taskId ?? "";
    if (!taskId) {
      const reason = json.msg || bodyText.slice(0, 160) || "no taskId";
      return { error: `kie submit rejected (HTTP ${res.status}, code ${json.code ?? "?"}: ${reason})` };
    }
    return { taskId };
  } catch (e) {
    return { error: `kie submit error: ${(e as Error).message}` };
  }
}

/** Poll a kie.ai job once: the result url when done, `pending` while it runs,
 *  or kie's real reason on failure. Network blips report `pending` so the client
 *  keeps trying rather than giving up. */
export async function pollKieJob(
  taskId: string,
): Promise<{ url: string } | { pending: true } | { error: string }> {
  const key = await serviceKey("kie");
  if (!key) return { error: NO_KEY };
  try {
    const res = await fetch(`${KIE_BASE}/record-info?taskId=${encodeURIComponent(taskId)}`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    const d = (await res.json()) as {
      data?: { successFlag?: number; errorMessage?: string; response?: { resultUrls?: string[] } };
    };
    const flag = d?.data?.successFlag;
    if (flag === 1) {
      const url = d?.data?.response?.resultUrls?.[0];
      return url ? { url } : { error: "kie returned no image url" };
    }
    if (flag === 2 || flag === 3) {
      return { error: d.data?.errorMessage ? `kie generation failed: ${d.data.errorMessage}` : "kie generation failed" };
    }
    return { pending: true };
  } catch {
    return { pending: true };
  }
}

/**
 * Submit a prompt and poll until the image is ready, or until `deadline`
 * (epoch ms) passes. The deadline is shared across the submit + a possible
 * retry (see generateImage) so the whole call is bounded under the 300s
 * serverless cap no matter how many transient failures occur. Returns
 * {url} or {error}.
 */
async function kieAttempt(prompt: string, opts: KieImageOpts, deadline: number): Promise<ImageGenResult> {
  const job = await submitKieJob(prompt, opts);
  if ("error" in job) return job;
  while (Date.now() + KIE_POLL_MS < deadline) {
    await sleep(KIE_POLL_MS);
    const r = await pollKieJob(job.taskId);
    if (!("pending" in r)) return r;
  }
  return { error: "kie generation timed out" };
}

// Whole-call budget (submit + poll + one retry), kept under the 300s Vercel cap
// with margin for download/badge/upload afterwards. The clean & scene slides run
// concurrently, so the route's wall-clock is ≈ this, not twice it.
export const KIE_TOTAL_BUDGET_MS = 230_000;
// A retry only helps if there's time for a fresh generation to plausibly finish.
export const KIE_RETRY_MIN_REMAINING_MS = 70_000;

export async function generateImage(
  prompt: string,
  opts: KieImageOpts = {},
  /** Epoch-ms deadline shared with the caller's other attempts; defaults to now + 230s. */
  deadlineAt?: number,
): Promise<ImageGenResult> {
  // kie.ai's gpt4o-image fails ~10–15% of generations transiently (per Valentin's
  // notes in drinkbring-product-catalog/scripts/image-generation/README.md). A
  // single retry on a "generation failed" / "no image url" / "timed out" turns
  // most of those into successes for ~$0.02 extra. The retry shares one deadline
  // with the first attempt so the total can never overrun the serverless cap.
  // Submit/network errors aren't retried — they're usually configuration.
  const deadline = deadlineAt ?? Date.now() + KIE_TOTAL_BUDGET_MS;
  const first = await kieAttempt(prompt, opts, deadline);
  if ("url" in first) return first;
  // Retry transient failures (kie's gpt4o-image flakes ~10–15%), but never a
  // fetch failure — the ref won't become reachable on a second try, so retrying
  // just burns credits. `startsWith` keeps matching now that the error may carry
  // kie's appended reason.
  const retryable =
    !/fetch/i.test(first.error) &&
    (first.error.startsWith("kie generation failed") ||
      first.error.startsWith("kie returned no image url") ||
      first.error.startsWith("kie generation timed out"));
  if (!retryable) return first;
  if (Date.now() > deadline - KIE_RETRY_MIN_REMAINING_MS) return first;
  const second = await kieAttempt(prompt, opts, deadline);
  if ("url" in second) return second;
  return { error: `${first.error} (retry: ${second.error})` };
}

/** Free: reads the balance. kie answers HTTP 200 even for a wrong key; the real
 *  verdict is `code` in the body. */
export function checkKieKey(key: string): Promise<KeyCheck> {
  return checkCall(
    (signal) => fetch(`${KIE_HOST}/chat/credit`, { headers: { Authorization: `Bearer ${key}` }, signal }),
    async (res) => {
      const d = (await res.json()) as { code?: number; data?: unknown };
      if (d.code === 401 || d.code === 403 || res.status === 401) return { result: "rejected", detail: REJECTED };
      if (d.code !== 200 || typeof d.data !== "number") {
        return { result: "unreachable", detail: "kie.ai отговори неочаквано." };
      }
      const credit = d.data.toLocaleString("bg-BG", { maximumFractionDigits: 2 });
      return d.data > 0
        ? { result: "ok", detail: `Баланс: ${credit} кредита.` }
        : { result: "attention", detail: `Балансът е ${credit} кредита. Сметката трябва да се зареди, иначе снимките спират.` };
    },
  );
}
