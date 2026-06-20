/**
 * Brand-logo slide for the per-product image set.
 *
 * Slide 2 of Valentin's 3-slide spec (see drinkbring-product-catalog/scripts/
 * image-generation/README.md), which he spec'd but never built. Logo comes from
 * Clearbit's free endpoint (no auth, no key), and the brand domain is guessed
 * with one Claude-haiku call cached per-process so the same brand across many
 * products only costs one lookup.
 *
 * Output: a 1024×1024 white canvas with the brand logo centred and our
 * DrinkBring badge bottom-right (matching slide 1's corner mark). Returns null
 * if the domain can't be guessed or the logo isn't in Clearbit — the caller
 * degrades gracefully, since a missing brand slide is cosmetic, not fatal.
 */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import path from "node:path";
import fs from "node:fs";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

const LOGO_PATH = path.join(process.cwd(), "public/brand/drinkbring-logo.png");
const CLEARBIT_BASE = "https://logo.clearbit.com";
const MEDIA_BUCKET = "media";
const HAIKU = "claude-haiku-4-5-20251001";
const ANTHROPIC_VERSION = "2023-06-01";

// In-process cache: same brand across multiple products in one operator session
// avoids re-asking the LLM and re-paying Clearbit. Empty string = looked up and
// found nothing (also cached so we don't retry doomed lookups in a loop).
const domainCache = new Map<string, string>();

/** Coarse cache key — first two words of the name catches the brand for most
 *  liquor SKUs ("Bombay Sapphire Gin 700ml" → "bombay sapphire"). */
function brandKey(name: string): string {
  return name.toLowerCase().split(/\s+/).slice(0, 2).join(" ").trim();
}

export async function guessBrandDomain(productName: string): Promise<string | null> {
  const key = brandKey(productName);
  if (domainCache.has(key)) return domainCache.get(key) || null;

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    domainCache.set(key, "");
    return null;
  }

  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: HAIKU,
        max_tokens: 60,
        messages: [
          {
            role: "user",
            content:
              `What is the official website domain (no protocol, no path) for the brand of this alcoholic product? ` +
              `Reply with ONLY the domain (e.g. "glenfiddich.com") or the single word "unknown".\n\nProduct: ${productName}`,
          },
        ],
      }),
    });
    const data = (await res.json()) as { content?: Array<{ text?: string }> };
    const text = data?.content?.[0]?.text?.trim().toLowerCase() ?? "";
    const domain = text.replace(/^https?:\/\//, "").replace(/\/.*$/, "").trim();
    const ok = domain !== "unknown" && /^[a-z0-9-]+\.[a-z0-9.-]+$/.test(domain);
    const result = ok ? domain : "";
    domainCache.set(key, result);
    return result || null;
  } catch {
    domainCache.set(key, "");
    return null;
  }
}

export async function fetchBrandLogo(domain: string, size = 512): Promise<Buffer | null> {
  try {
    const res = await fetch(`${CLEARBIT_BASE}/${encodeURIComponent(domain)}?size=${size}&format=png`);
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

export async function composeBrandSlide(logoBuf: Buffer): Promise<Buffer> {
  const SIZE = 1024;
  const canvas = createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, SIZE, SIZE);

  const logo = await loadImage(logoBuf);
  // Fit the logo inside ~58% × 45% of the canvas, preserving aspect ratio.
  // Wide logos (Bombay Sapphire, Macallan) hit the width cap; tall mark-only
  // logos (Glenfiddich stag) hit the height cap. Either way the badge corner
  // stays clear.
  const maxW = SIZE * 0.58;
  const maxH = SIZE * 0.45;
  const scale = Math.min(maxW / logo.width, maxH / logo.height);
  const w = logo.width * scale;
  const h = logo.height * scale;
  ctx.drawImage(logo, (SIZE - w) / 2, (SIZE - h) / 2, w, h);

  // DrinkBring badge bottom-right, same circular clip as slide 1 so the black
  // square corners drop out. Optional — never fail over a missing badge file.
  if (fs.existsSync(LOGO_PATH)) {
    try {
      const badge = await loadImage(LOGO_PATH);
      const badgeSize = Math.round(SIZE * 0.13);
      const pad = Math.round(SIZE * 0.04);
      const bx = SIZE - badgeSize - pad;
      const by = SIZE - badgeSize - pad;
      const r = badgeSize / 2;
      ctx.save();
      ctx.beginPath();
      ctx.arc(bx + r, by + r, r, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(badge, bx, by, badgeSize, badgeSize);
      ctx.restore();
    } catch {
      // badge optional
    }
  }
  return canvas.toBuffer("image/png");
}

export type BrandSlideResult = { url: string } | { error: string };

/** One-shot: guess domain → fetch Clearbit logo → compose → upload. */
export async function generateBrandSlide(
  productName: string,
  storageKeyBase: string,
): Promise<BrandSlideResult> {
  const domain = await guessBrandDomain(productName);
  if (!domain) return { error: "не разпознах марката" };
  const logo = await fetchBrandLogo(domain);
  if (!logo) return { error: `липсва лого за ${domain}` };
  let buf: Buffer;
  try {
    buf = await composeBrandSlide(logo);
  } catch (e) {
    return { error: `композиране на лого пропадна: ${(e as Error).message}` };
  }

  const sb = getSupabaseAdminClient();
  if (!sb) return { url: `data:image/png;base64,${buf.toString("base64")}` };

  const key = `${storageKeyBase}.png`;
  const { error } = await sb.storage
    .from(MEDIA_BUCKET)
    .upload(key, buf, { contentType: "image/png", upsert: true });
  if (error) return { error: `Storage upload failed: ${error.message}` };

  const publicUrl = sb.storage.from(MEDIA_BUCKET).getPublicUrl(key).data.publicUrl;
  return { url: `${publicUrl}?v=${Date.now()}` };
}
