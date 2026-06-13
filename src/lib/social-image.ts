/**
 * Social creative image generation via kie.ai gpt4o-image.
 *
 * Mirrors the proven submit→poll flow in tools/content-studio/pipeline/generate.py
 * (the AI Content Studio). Server-only: reads KIE_API_KEY from the environment,
 * which has no NEXT_PUBLIC_ prefix so it never reaches the browser.
 *
 * Returns a hosted image URL on success. kie.ai's result URLs are NOT permanent,
 * so callers persist the durable one from rehostImage() (below) — it downloads
 * the kie.ai image and re-uploads it to the public `media` Storage bucket.
 */
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

const KIE_BASE = "https://api.kie.ai/api/v1/gpt4o-image";

const MEDIA_BUCKET = "media";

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

function extFor(contentType: string): string {
  if (contentType.includes("jpeg") || contentType.includes("jpg")) return "jpg";
  if (contentType.includes("webp")) return "webp";
  if (contentType.includes("gif")) return "gif";
  return "png";
}

/**
 * Download a (temporary) remote image and re-upload it to the public `media`
 * Supabase Storage bucket, returning a DURABLE public URL that survives kie.ai's
 * expiry. `keyBase` is the object path without extension (e.g. "blog/42/hero");
 * the real extension is derived from the source content-type.
 *
 * Fail-soft by design: any problem (no service key, fetch error, upload error)
 * returns the original `sourceUrl` rather than throwing — a storage hiccup must
 * never lose a freshly-generated (and already-paid-for) image. The returned URL
 * carries a `?v=` cache-buster so re-generations show immediately despite the
 * stable storage key.
 */
export async function rehostImage(
  sourceUrl: string,
  keyBase: string,
): Promise<string> {
  const sb = getSupabaseAdminClient();
  if (!sb) return sourceUrl;
  try {
    const res = await fetch(sourceUrl);
    if (!res.ok) {
      console.error(`rehostImage: source fetch ${res.status} for ${sourceUrl}`);
      return sourceUrl;
    }
    const contentType = res.headers.get("content-type") ?? "image/png";
    const body = Buffer.from(await res.arrayBuffer());
    const key = `${keyBase}.${extFor(contentType)}`;
    const { error } = await sb.storage
      .from(MEDIA_BUCKET)
      .upload(key, body, { contentType, upsert: true });
    if (error) {
      console.error(`rehostImage: upload failed (${key}): ${error.message}`);
      return sourceUrl;
    }
    const publicUrl = sb.storage.from(MEDIA_BUCKET).getPublicUrl(key).data.publicUrl;
    // Stable key + upsert means the URL is reused on re-generate; bust the CDN
    // cache so the operator sees the new image, not the overwritten old one.
    return `${publicUrl}?v=${Date.now()}`;
  } catch (e) {
    console.error(`rehostImage error (${keyBase}): ${(e as Error).message}`);
    return sourceUrl;
  }
}
