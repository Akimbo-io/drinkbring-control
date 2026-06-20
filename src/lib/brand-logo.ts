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
import { findLogoImage } from "@/lib/image-search";

const LOGO_PATH = path.join(process.cwd(), "public/brand/drinkbring-logo.png");
const BRANDFETCH_CDN = "https://cdn.brandfetch.io";
const MEDIA_BUCKET = "media";
const HAIKU = "claude-haiku-4-5-20251001";
const ANTHROPIC_VERSION = "2023-06-01";

// In-process cache: same brand across multiple products in one operator session
// avoids re-asking the LLM and re-paying Clearbit. Empty string = looked up and
// found nothing (also cached so we don't retry doomed lookups in a loop).
const brandNameCache = new Map<string, string>();

/** Coarse cache key — first two words of the name catches the brand for most
 *  liquor SKUs ("Bombay Sapphire Gin 700ml" → "bombay sapphire"). */
function brandKey(name: string): string {
  return name.toLowerCase().split(/\s+/).slice(0, 2).join(" ").trim();
}

/**
 * Ask Claude-haiku to extract just the brand name (not the domain — domains
 * are unreliable from training data alone). Returns e.g. "Glenfiddich",
 * "Bombay Sapphire", or "" when the model can't identify the brand.
 */
export async function extractBrandName(productName: string): Promise<string> {
  const key = brandKey(productName);
  if (brandNameCache.has(key)) return brandNameCache.get(key) ?? "";

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    brandNameCache.set(key, "");
    return "";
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
        max_tokens: 40,
        messages: [
          {
            role: "user",
            content:
              `Extract ONLY the brand name from this alcoholic-drink product listing — no spirit type, ` +
              `no age statement, no volume, no ABV, no edition. Reply with the brand name in English ` +
              `Latin script (transliterating Cyrillic if needed) or the single word "unknown".\n\n` +
              `Examples:\n` +
              `"Уиски Glenfiddich 15 Solera Reserve 1л. 40%" → Glenfiddich\n` +
              `"Bombay Sapphire GIn 700ml. 40%" → Bombay Sapphire\n` +
              `"Ром Bacardi Carta Blanca 0.7l 37.5%" → Bacardi\n` +
              `"Macallan Double Cask 12y 700ml" → Macallan\n\n` +
              `Product: ${productName}`,
          },
        ],
      }),
    });
    const data = (await res.json()) as { content?: Array<{ text?: string }> };
    const raw = data?.content?.[0]?.text?.trim() ?? "";
    const cleaned = raw.replace(/^["']|["']$/g, "").trim();
    const looksReal =
      cleaned.length > 0 &&
      cleaned.toLowerCase() !== "unknown" &&
      /^[A-Za-z][A-Za-z0-9 .'&-]{0,60}$/.test(cleaned);
    const result = looksReal ? cleaned : "";
    brandNameCache.set(key, result);
    return result;
  } catch {
    brandNameCache.set(key, "");
    return "";
  }
}

/** Candidate domains to try against Brandfetch. We try the obvious shapes most
 *  liquor brands actually use, in order of likelihood. */
function domainCandidates(brand: string): string[] {
  const slug = brand.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const dashed = brand.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const candidates = new Set<string>();
  if (slug) {
    candidates.add(`${slug}.com`);
    candidates.add(`the${slug}.com`); // themacallan.com, theglenlivet.com
    candidates.add(`${slug}.co.uk`);
  }
  if (dashed && dashed !== slug) candidates.add(`${dashed}.com`);
  return [...candidates];
}

/**
 * Brandfetch's free CDN gives high-quality logos but now requires a clientId.
 * Skipped when BRANDFETCH_CLIENT_ID isn't set — operator can add one later for
 * better quality without us changing code. https://docs.brandfetch.com/docs/
 * logo-link is the public reference.
 */
async function tryBrandfetch(domain: string): Promise<Buffer | null> {
  const cid = process.env.BRANDFETCH_CLIENT_ID;
  if (!cid) return null;
  try {
    const res = await fetch(
      `${BRANDFETCH_CDN}/${encodeURIComponent(domain)}/w/512/h/512?c=${encodeURIComponent(cid)}`,
      { redirect: "follow" },
    );
    if (!res.ok) return null;
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.startsWith("image/")) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 2048) return null;
    return buf;
  } catch {
    return null;
  }
}

async function tryImageSearch(brand: string): Promise<Buffer | null> {
  const url = await findLogoImage(brand);
  if (!url) return null;
  try {
    const res = await fetch(url, {
      headers: {
        "user-agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
      },
    });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

/**
 * Find a brand logo. Tries Brandfetch (if BRANDFETCH_CLIENT_ID is set) on a
 * couple of candidate domains for higher quality, then falls back to DuckDuckGo
 * image search for "<brand> logo png transparent". DDG is the workhorse — we
 * verified Clearbit's free logo endpoint is dead post-HubSpot acquisition, so
 * without a Brandfetch key the DDG path is the only one that runs. Returns raw
 * image bytes; the caller composes the slide.
 */
export async function fetchBrandLogo(brand: string): Promise<Buffer | null> {
  if (process.env.BRANDFETCH_CLIENT_ID) {
    for (const domain of domainCandidates(brand)) {
      const buf = await tryBrandfetch(domain);
      if (buf) return buf;
    }
  }
  return tryImageSearch(brand);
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

/** One-shot: extract brand → find logo (Clearbit then DDG) → compose → upload. */
export async function generateBrandSlide(
  productName: string,
  storageKeyBase: string,
): Promise<BrandSlideResult> {
  const brand = await extractBrandName(productName);
  if (!brand) return { error: "не разпознах марката" };
  const logo = await fetchBrandLogo(brand);
  if (!logo) return { error: `липсва лого за „${brand}“` };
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
