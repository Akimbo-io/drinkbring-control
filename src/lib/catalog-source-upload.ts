/**
 * Receiving an operator-supplied source photo for a catalog product: validate it,
 * store it durably in Supabase Storage, and hand back a stable public URL. That
 * URL feeds the normal image pipeline as the product's `sourceRef` (it lives in
 * our public bucket, so resolveKieRef uses it as-is).
 */
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

// Same bucket the generated slides live in (private const in social-image.ts).
const MEDIA_BUCKET = "media";
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BYTES = 10 * 1024 * 1024;

/** Pure guard: returns an error object to reject, or null to accept. */
export function validateSourceUpload(input: { mime: string; size: number }): { error: string } | null {
  if (!ALLOWED.has(input.mime)) return { error: "Файлът трябва да е снимка (JPEG, PNG или WebP)." };
  if (input.size <= 0) return { error: "Файлът е празен." };
  if (input.size > MAX_BYTES) return { error: "Снимката е твърде голяма (макс. 10 MB)." };
  return null;
}

function extFor(mime: string): string {
  return mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
}

/** Short ascii slug for a fully-Cyrillic name, so the object key is stable. */
function slug(name: string): string {
  const s = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return s || "product";
}

/** Stable per-product source key base: `catalog/<idPart>-source`. Keyed off the
 *  CloudCart id when known, else the SKU, else a name slug, so a re-upload for the
 *  same product overwrites the same object. */
export function sourceKeyBase(product: { name: string; sku?: string | null }, productId?: number | null): string {
  const idPart = productId ?? product.sku ?? slug(product.name);
  return `catalog/${idPart}-source`;
}

/** Upload the buffer (upsert) and return a cache-busted public URL. */
export async function storeSourceImage(input: {
  buf: Buffer; mime: string; keyBase: string;
}): Promise<{ url: string } | { error: string }> {
  const sb = getSupabaseAdminClient();
  if (!sb) return { error: "Няма налично хранилище за снимки." };
  const key = `${input.keyBase}.${extFor(input.mime)}`;
  const { error } = await sb.storage
    .from(MEDIA_BUCKET)
    .upload(key, input.buf, { contentType: input.mime, upsert: true });
  if (error) return { error: error.message };
  const base = sb.storage.from(MEDIA_BUCKET).getPublicUrl(key).data.publicUrl;
  // ?v= so the operator sees the fresh upload immediately (mirrors rehostImage).
  return { url: `${base}?v=${Date.now()}` };
}
