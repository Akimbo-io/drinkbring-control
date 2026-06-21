/**
 * Slide 2 — the real brand logo on a clean square (Valentin's slide 2).
 *
 * Resolves the brand's domain via Brandfetch search, pulls the official logo via
 * the Brandfetch Brand API, measures its luminance, and composes it centered on
 * a dark or light square (dark logos on light, light logos on dark) so it always
 * reads. Uses @napi-rs/canvas like the other slides.
 *
 * Best-effort and fully skippable: with no BRANDFETCH_API_KEY, or when the brand
 * has no resolvable domain/logo, returns null and the pipeline simply omits
 * slide 2 (no error). Slide 1 + slide 3 still ship.
 */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { fetchImageBuffer } from "@/lib/product-images/storage";

const BF_SEARCH = "https://api.brandfetch.io/v2/search";
const BF_BRAND = "https://api.brandfetch.io/v2/brands";

/** Resolve a brand name to its primary domain via Brandfetch search. */
async function resolveDomain(brand: string, key: string): Promise<string | null> {
  try {
    const res = await fetch(`${BF_SEARCH}/${encodeURIComponent(brand)}?c=${key}`);
    if (!res.ok) return null;
    const list = (await res.json()) as Array<{ domain?: string; name?: string }>;
    return list.find((b) => b.domain)?.domain ?? null;
  } catch {
    return null;
  }
}

/** Best logo image URL for a domain (prefer full logo, then symbol/icon; PNG). */
async function fetchLogoUrl(domain: string, key: string): Promise<string | null> {
  try {
    const res = await fetch(`${BF_BRAND}/${domain}`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      logos?: Array<{
        type?: string;
        theme?: string;
        formats?: Array<{ src?: string; format?: string }>;
      }>;
    };
    const logos = data.logos ?? [];
    const order = ["logo", "symbol", "icon"];
    for (const t of order) {
      const hit = logos.find((l) => l.type === t);
      const fmt =
        hit?.formats?.find((f) => f.format === "png") ?? hit?.formats?.[0];
      if (fmt?.src) return fmt.src;
    }
    return null;
  } catch {
    return null;
  }
}

/** Mean luminance (0..255) over non-transparent pixels. */
function meanLuminance(buf: Buffer, img: Awaited<ReturnType<typeof loadImage>>): number {
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, img.width, img.height);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 24) continue;
    sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    count++;
  }
  return count ? sum / count : 128;
}

export async function buildBrandLogoSlide(
  input: { brand?: string | null; brandDomain?: string | null },
  opts: { size?: number } = {},
): Promise<Buffer | null> {
  const key = process.env.BRANDFETCH_API_KEY;
  if (!key) return null;
  const brand = (input.brand ?? "").trim();
  const domain = input.brandDomain || (brand ? await resolveDomain(brand, key) : null);
  if (!domain) return null;

  const logoUrl = await fetchLogoUrl(domain, key);
  if (!logoUrl) return null;

  let logoBuf: Buffer;
  try {
    logoBuf = await fetchImageBuffer(logoUrl);
  } catch {
    return null;
  }

  const S = opts.size ?? 1200;
  const img = await loadImage(logoBuf);
  const lum = meanLuminance(logoBuf, img);
  // Light logo → dark background, and vice-versa.
  const bg = lum > 150 ? "#15110c" : "#ffffff";

  const out = createCanvas(S, S);
  const o = out.getContext("2d");
  o.fillStyle = bg;
  o.fillRect(0, 0, S, S);

  // Fit the logo into the central ~58% with margin, preserving aspect ratio.
  const box = S * 0.58;
  const scale = Math.min(box / img.width, box / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  o.drawImage(img, (S - dw) / 2, (S - dh) / 2, dw, dh);

  return out.toBuffer("image/png");
}
