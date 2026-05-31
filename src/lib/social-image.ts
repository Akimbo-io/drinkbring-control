/**
 * Social creative image generation via kie.ai gpt4o-image.
 *
 * Mirrors the proven submit→poll flow in tools/content-studio/pipeline/generate.py
 * (the AI Content Studio). Server-only: reads KIE_API_KEY from the environment,
 * which has no NEXT_PUBLIC_ prefix so it never reaches the browser.
 *
 * Returns a hosted image URL on success. NOTE: kie.ai's result URLs are not
 * guaranteed permanent — for durable storage, download + re-upload to Supabase
 * Storage and persist that URL instead (future work).
 */
const KIE_BASE = "https://api.kie.ai/api/v1/gpt4o-image";

const STYLE =
  " Cinematic studio lighting, rich shadows, editorial drinks photography," +
  " premium brand aesthetic, high detail, photorealistic, no text, no watermark, no logo.";

export type ImageGenResult = { url: string } | { error: string };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function buildPrompt(productName: string | null, caption: string | null): string {
  const subject = productName
    ? `Premium product marketing photo of ${productName}.`
    : "Premium alcohol product marketing photo.";
  const theme = caption ? ` Theme: ${caption.replace(/\s+/g, " ").trim().slice(0, 300)}.` : "";
  return subject + theme + STYLE;
}

/**
 * Submit a prompt and poll until the image is ready. Bounded to fit a 300s
 * serverless cap (48 × 5s = 240s of polling + submit). Returns {url} or {error}.
 */
export async function generateImage(
  prompt: string,
  opts: { size?: string; refImageUrl?: string } = {},
): Promise<ImageGenResult> {
  const key = process.env.KIE_API_KEY;
  if (!key) return { error: "KIE_API_KEY not configured" };

  const payload: Record<string, unknown> = {
    size: opts.size ?? "3:2",
    nVariants: 1,
    prompt,
  };
  if (opts.refImageUrl) payload.filesUrl = [opts.refImageUrl];

  let taskId = "";
  try {
    const res = await fetch(`${KIE_BASE}/generate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = (await res.json()) as { data?: { taskId?: string } };
    taskId = json?.data?.taskId ?? "";
    if (!taskId) return { error: `kie submit failed (HTTP ${res.status})` };
  } catch (e) {
    return { error: `kie submit error: ${(e as Error).message}` };
  }

  for (let i = 0; i < 48; i++) {
    await sleep(5000);
    try {
      const res = await fetch(
        `${KIE_BASE}/record-info?taskId=${encodeURIComponent(taskId)}`,
        { headers: { Authorization: `Bearer ${key}` } },
      );
      const d = (await res.json()) as {
        data?: { successFlag?: number; response?: { resultUrls?: string[] } };
      };
      const flag = d?.data?.successFlag;
      if (flag === 1) {
        const url = d?.data?.response?.resultUrls?.[0];
        return url ? { url } : { error: "kie returned no image url" };
      }
      if (flag === 2 || flag === 3) return { error: "kie generation failed" };
    } catch {
      // transient poll error — keep trying within the bound
    }
  }
  return { error: "kie generation timed out" };
}
