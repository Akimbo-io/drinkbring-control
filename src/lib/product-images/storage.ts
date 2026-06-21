/**
 * Storage helpers for the product-image pipeline.
 *
 * All generated slides live in the public `media` Supabase Storage bucket (the
 * same bucket social/blog images use), under `catalog/<slug>/...`. We keep the
 * generated images in OUR app only — they are shown for review in the dashboard
 * and never touch the live shop until a human approves them.
 */
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

const MEDIA_BUCKET = "media";

/** ascii-safe storage-key fragment from a (possibly Cyrillic) string. */
export function keySlug(input: string): string {
  const ascii = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  if (ascii) return ascii;
  // All-Cyrillic name → stable short hash so the storage key is deterministic.
  let h = 0;
  for (let i = 0; i < input.length; i++) h = (h * 31 + input.charCodeAt(i)) >>> 0;
  return `p${h.toString(36)}`;
}

/** Download a remote image into a Buffer. Throws on failure. */
export async function fetchImageBuffer(url: string): Promise<Buffer> {
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 DrinkBringBot" } });
  if (!res.ok) throw new Error(`fetch ${res.status} for ${url.slice(0, 80)}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Upload a buffer to the public `media` bucket and return a durable public URL
 * with a cache-buster. `keyBase` is the object path without extension
 * (e.g. "catalog/jack/slide1"). Returns null when storage isn't configured.
 */
export async function uploadImageBuffer(
  buf: Buffer,
  keyBase: string,
  contentType = "image/png",
): Promise<string | null> {
  const sb = getSupabaseAdminClient();
  if (!sb) return null;
  const ext = contentType.includes("jpeg") ? "jpg" : contentType.includes("webp") ? "webp" : "png";
  const key = `${keyBase}.${ext}`;
  const { error } = await sb.storage
    .from(MEDIA_BUCKET)
    .upload(key, buf, { contentType, upsert: true });
  if (error) throw new Error(`storage upload failed (${key}): ${error.message}`);
  const publicUrl = sb.storage.from(MEDIA_BUCKET).getPublicUrl(key).data.publicUrl;
  return `${publicUrl}?v=${Date.now()}`;
}
