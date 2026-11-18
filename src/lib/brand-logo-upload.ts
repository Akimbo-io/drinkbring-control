/**
 * Receiving the real brand logo from the team („Качи лого на марката" in the
 * catalog review panel). The file is validated, normalised to PNG (SVG is
 * rasterised crisp at a large size, raster formats are re-encoded), and stored
 * ONCE per brand at `brand-logos/<brand-slug>.png` in the `media` bucket.
 * generateBrandSlide checks that folder before any automatic logo source, so
 * every later product of the brand uses it. Re-uploading the same brand simply
 * overwrites its file (upsert); nothing is ever deleted.
 */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { sanitizePngForCanvas } from "@/lib/png-sanitize";
import { brandLogoKey } from "@/lib/brand-logo-key";

const MEDIA_BUCKET = "media";
const ALLOWED = new Set(["image/png", "image/jpeg", "image/webp", "image/svg+xml"]);
const MAX_BYTES = 5 * 1024 * 1024;
/** Longest side of a rasterised SVG. The slide is 1024 px and the logo fills at
 *  most 78% of it, so this leaves headroom without a huge file. */
const SVG_RASTER_PX = 1600;
/** Longest side kept for a raster upload (bigger files are scaled down). */
const RASTER_MAX_PX = 2000;

/** Pure guard: returns an error object to reject, or null to accept. */
export function validateBrandLogoUpload(input: { mime: string; size: number }): { error: string } | null {
  if (!ALLOWED.has(input.mime)) return { error: "Логото трябва да е PNG, SVG, JPG или WebP." };
  if (input.size <= 0) return { error: "Файлът е празен." };
  if (input.size > MAX_BYTES) return { error: "Логото е твърде голямо (макс. 5 MB)." };
  return null;
}

/**
 * Give an SVG explicit pixel width/height on its root element so the canvas
 * renders the vector at full resolution. Drawing a small intrinsic-size SVG
 * scaled up comes out blurry; sizing the root first comes out crisp. Uses the
 * viewBox (else the existing width/height) for the aspect ratio. Pure.
 */
export function sizeSvgForRaster(svg: string, longest = SVG_RASTER_PX): string {
  const m = /<svg\b[^>]*>/i.exec(svg);
  if (!m) return svg;
  const tag = m[0];
  const num = (re: RegExp) => {
    const v = re.exec(tag)?.[1];
    const n = v ? parseFloat(v) : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  let w: number | null = null;
  let h: number | null = null;
  const vb = /\bviewBox\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
  if (vb) {
    const parts = vb.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) [w, h] = [parts[2], parts[3]];
  }
  if (!w || !h) {
    w = num(/\bwidth\s*=\s*["']?\s*([\d.]+)/i);
    h = num(/\bheight\s*=\s*["']?\s*([\d.]+)/i);
  }
  if (!w || !h) return svg;
  const scale = longest / Math.max(w, h);
  const W = Math.round(w * scale);
  const H = Math.round(h * scale);
  // Keep the viewBox so the drawing scales; without one, add it from the old size.
  const stripped = tag
    .replace(/\s(width|height)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\/?>$/, "");
  const selfClosing = /\/>$/.test(tag);
  const viewBox = vb ? "" : ` viewBox="0 0 ${w} ${h}"`;
  const next = `${stripped} width="${W}" height="${H}"${viewBox}${selfClosing ? "/>" : ">"}`;
  return svg.replace(tag, next);
}

/**
 * Decode the upload and re-encode it as a PNG (transparency kept). Throws when
 * the file can't be read as an image, so the route can say so plainly.
 */
export async function normalizeLogoToPng(buf: Buffer, mime: string): Promise<Buffer> {
  const src =
    mime === "image/svg+xml"
      ? Buffer.from(sizeSvgForRaster(buf.toString("utf8")), "utf8")
      : sanitizePngForCanvas(buf);
  const img = await loadImage(src);
  if (!img.width || !img.height) throw new Error("empty image");
  const scale = Math.min(1, RASTER_MAX_PX / Math.max(img.width, img.height));
  const W = Math.max(1, Math.round(img.width * scale));
  const H = Math.max(1, Math.round(img.height * scale));
  const c = createCanvas(W, H);
  c.getContext("2d").drawImage(img, 0, 0, W, H);
  return c.toBuffer("image/png");
}

/** Store the brand's logo (upsert, same key every time) and return its URL. */
export async function storeBrandLogo(
  slug: string,
  png: Buffer,
): Promise<{ url: string } | { error: string }> {
  const sb = getSupabaseAdminClient();
  if (!sb) return { error: "Няма налично хранилище за снимки." };
  const key = brandLogoKey(slug);
  const { error } = await sb.storage
    .from(MEDIA_BUCKET)
    .upload(key, png, { contentType: "image/png", upsert: true });
  if (error) return { error: error.message };
  const base = sb.storage.from(MEDIA_BUCKET).getPublicUrl(key).data.publicUrl;
  return { url: `${base}?v=${Date.now()}` };
}
