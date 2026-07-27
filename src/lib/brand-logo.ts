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
import { createCanvas, loadImage, GlobalFonts, type SKRSContext2D } from "@napi-rs/canvas";
import path from "node:path";
import fs from "node:fs";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { findLogoImage } from "@/lib/image-search";
import { generateImageFromRef } from "@/lib/social-image";
import { sanitizePngForCanvas } from "@/lib/png-sanitize";

const BRANDFETCH_CDN = "https://cdn.brandfetch.io";
const MEDIA_BUCKET = "media";
const HAIKU = "claude-haiku-4-5-20251001";
const ANTHROPIC_VERSION = "2023-06-01";

// Typographic brand-card fallback (see composeBrandNameSlide): the same serif +
// brand gold the blog cover uses, so a logo-less brand slide still looks on-brand.
const FONT_PATH = path.join(process.cwd(), "src/assets/fonts/CormorantGaramond.ttf");
const FONT_FAMILY = "Cormorant Garamond";
const BRASS = "#c79a52"; // brand gold

let fontRegistered = false;
function ensureFont(): boolean {
  if (fontRegistered) return true;
  try {
    if (fs.existsSync(FONT_PATH)) {
      GlobalFonts.registerFromPath(FONT_PATH, FONT_FAMILY);
      fontRegistered = true;
    }
  } catch {
    // fall back to a generic serif if registration fails — never block a slide
  }
  return fontRegistered;
}

/** Greedy word-wrap against the currently-set ctx.font. */
function wrapToWidth(ctx: SKRSContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const trial = cur ? `${cur} ${w}` : w;
    if (!cur || ctx.measureText(trial).width <= maxWidth) {
      cur = trial;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

// In-process cache: same brand across multiple products in one operator session
// avoids re-asking the LLM and re-paying Clearbit. Empty string = looked up and
// found nothing (also cached so we don't retry doomed lookups in a loop).
const brandNameCache = new Map<string, string>();

/**
 * Cache key: the WHOLE normalized name.
 *
 * This used to be the first two words, on the theory that a liquor SKU leads
 * with its brand ("Bombay Sapphire Gin 700ml" → "bombay sapphire"). Bulgarian
 * listings lead with the category instead, so „Червено вино Tagaro Gravita…"
 * and „Червено вино Le Petit Balthazar…" collided on „червено вино" and the
 * second product was served the FIRST one's brand — which then picked the wrong
 * same-brand siblings, and the wrong cached brand slide.
 *
 * One LLM call per distinct product is the honest cost; the call is haiku with a
 * 40-token cap, and the expensive things downstream (brand slide, sibling
 * lookup) are cached by the resolved brand anyway.
 */
function brandKey(name: string): string {
  return name.toLowerCase().replace(/\s+/g, " ").trim();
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
              `The name may be written entirely in Bulgarian Cyrillic as a phonetic ` +
              `spelling of an international brand — transliterate it back, even when ` +
              `it reads like a literal phrase.\n\n` +
              `Examples:\n` +
              `"Уиски Glenfiddich 15 Solera Reserve 1л. 40%" → Glenfiddich\n` +
              `"Bombay Sapphire GIn 700ml. 40%" → Bombay Sapphire\n` +
              `"Ром Bacardi Carta Blanca 0.7l 37.5%" → Bacardi\n` +
              `"Macallan Double Cask 12y 700ml" → Macallan\n` +
              `"ГЛЕНФИДИХ 15Г. 0.7л 40%" → Glenfiddich\n` +
              `"ДЖАК ДАНИЕЛС 0.7л/40" → Jack Daniel's\n` +
              `"4 РОЗИ 1л/40" → Four Roses\n\n` +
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

type LogoAnalysis = {
  /** Source crop rect (uniform border trimmed off). */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** False when this logo cannot sit on a white plate (see analyzeLogo). */
  onWhite: boolean;
};

/**
 * Decide whether a fetched logo can be used at all, and where to crop it.
 *
 * The plate is ALWAYS white. It used to be picked from the logo's own dominant
 * colour, on the theory that a dark-plate logo should melt into a dark slide.
 * In practice that made the Марка tile a lottery: one product came back on
 * white, the next on charcoal, the next on whatever colour a scraped crop
 * happened to be. Tagaro shipped as a small white label box marooned on a black
 * square, because the file was not a logo at all but a photo of a label on a
 * dark card, and its dominant colour was the card.
 *
 * So the rule is now one rule: every brand slide is on white. A logo that can't
 * read on white (a white-on-transparent wordmark, or an opaque crop carrying its
 * own coloured background) is REFUSED here, and generateBrandSlide falls through
 * to the gpt-image-2 path, which redraws the real mark centred on clean white.
 * A consistent set beats an occasionally-cheaper slide.
 *
 * Step 1 is unchanged: trim a uniform border (white margin or transparent
 * padding) so a framed logo doesn't float in a card. Single corner samples were
 * unreliable (a thin white margin reads as "white background"), so we use the
 * bounding box + a colour histogram.
 */
function analyzeLogo(logo: import("@napi-rs/canvas").Image): LogoAnalysis {
  const w = logo.width;
  const h = logo.height;
  const off = createCanvas(w, h);
  const octx = off.getContext("2d");
  octx.drawImage(logo, 0, 0);
  const { data } = octx.getImageData(0, 0, w, h);
  const at = (x: number, y: number) => (y * w + x) * 4;
  const lumRGB = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

  // Border reference = top-left pixel. Border is "transparent" or "this colour".
  const b0 = at(0, 0);
  const ba = data[b0 + 3];
  const transparentBorder = ba < 32;
  const TOL = 20;
  const isBorder = (i: number): boolean => {
    const a = data[i + 3];
    if (transparentBorder) return a < 32;
    return (
      a >= 32 &&
      Math.abs(data[i] - data[b0]) <= TOL &&
      Math.abs(data[i + 1] - data[b0 + 1]) <= TOL &&
      Math.abs(data[i + 2] - data[b0 + 2]) <= TOL
    );
  };

  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!isBorder(at(x, y))) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) {
    // Whole image is one flat colour — there is no mark in here to show.
    return { sx: 0, sy: 0, sw: w, sh: h, onWhite: false };
  }
  const pad = Math.round(Math.min(w, h) * 0.015);
  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const sw = Math.min(w - sx, maxX - minX + 1 + 2 * pad);
  const sh = Math.min(h - sy, maxY - minY + 1 + 2 * pad);

  if (transparentBorder) {
    // Transparent logo: the "background" is empty, so the ink IS the content.
    // Dark ink (Absolut blue, Jack Daniel's black) reads on white. Light ink is
    // a wordmark drawn to sit on a dark plate, and would vanish — refuse it.
    let opaque = 0;
    let inkLumSum = 0;
    for (let y = sy; y < sy + sh; y++) {
      for (let x = sx; x < sx + sw; x++) {
        const i = at(x, y);
        if (data[i + 3] < 32) continue;
        opaque += 1;
        inkLumSum += lumRGB(data[i], data[i + 1], data[i + 2]);
      }
    }
    return { sx, sy, sw, sh, onWhite: opaque > 0 && inkLumSum / opaque <= 140 };
  }

  // Opaque file. Distinguish two cases that used to be lumped together and
  // blanket-refused:
  //
  //   (a) a real logo PRINTED ON WHITE — the crisp „Belvédere Vodka" wordmark,
  //       a flat PNG/JPEG on a white field. This is fine: dropped on our white
  //       plate the background blends invisibly, and we get the real logo for
  //       free instead of paying gpt-image-2 to approximate it.
  //   (b) a "picture of a logo" carrying a COLOURED/DARK background nobody chose
  //       — Tagaro was a white outer margin around a BLACK card holding a white
  //       label, and it shipped as a small box marooned on a black square.
  //
  // Checking the outer border alone can't tell them apart: Tagaro's outer margin
  // is white too. What separates them is what fills the CROP — a wordmark on
  // white is mostly white pixels with a minority of ink; a coloured card is
  // mostly non-white. So measure the near-white fraction inside the crop and only
  // accept a clearly white-background logo. Everything else still falls to the AI
  // path, which redraws the real mark centred on clean white.
  let whitePx = 0;
  let cropPx = 0;
  for (let y = sy; y < sy + sh; y++) {
    for (let x = sx; x < sx + sw; x++) {
      const i = at(x, y);
      cropPx++;
      if (data[i + 3] >= 250 && lumRGB(data[i], data[i + 1], data[i + 2]) >= 240) whitePx++;
    }
  }
  return { sx, sy, sw, sh, onWhite: cropPx > 0 && whitePx / cropPx >= 0.55 };
}

/**
 * Detect a "transparency preview" image: an OPAQUE bitmap whose background is a
 * white/grey CHECKERBOARD. Logo sites render transparent PNGs on a checkerboard
 * and some save that render as a real .png, so a clean ".png" URL is no
 * guarantee — compositing it yields an ugly checkerboard slide. We reject these
 * (the brand slide then skips). A genuine transparent logo (real alpha) and a
 * clean white-background logo both pass: the checkerboard signature is "opaque
 * AND lots of BOTH neutral white AND neutral mid-grey", which neither has.
 */
function looksLikeCheckerboard(logo: import("@napi-rs/canvas").Image): boolean {
  const w = logo.width;
  const h = logo.height;
  if (!w || !h) return false;
  const c = createCanvas(w, h);
  const cctx = c.getContext("2d");
  cctx.drawImage(logo, 0, 0);
  const { data } = cctx.getImageData(0, 0, w, h);
  const step = Math.max(4, Math.floor((w * h) / 40000)) * 4; // ~40k samples, pixel-aligned
  let total = 0;
  let transparent = 0;
  let white = 0;
  let grey = 0;
  for (let i = 0; i + 3 < data.length; i += step) {
    total++;
    if (data[i + 3] < 250) {
      transparent++;
      continue;
    }
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    if (mx - mn > 14) continue; // not a neutral grey/white
    if (mn >= 240) white++;
    else if (mn >= 180) grey++; // any neutral light grey below white (incl. ~#e8 checkerboards)
  }
  if (total === 0) return false;
  if (transparent / total > 0.05) return false; // genuine transparent logo
  // Opaque bitmap with BOTH neutral white AND neutral grey present == a
  // white/grey checkerboard (full like Jameson, or a halo around the mark like
  // Smirnoff). Clean white-bg logos have ~0% neutral grey; the threshold is low
  // so even a partial checkerboard border is caught and the slide skips.
  return white / total > 0.12 && grey / total > 0.04;
}

/**
 * Key a baked-in transparency checkerboard back out to real alpha.
 *
 * A flattened preview is not a bad logo, it is a good logo with the wrong
 * background — Bombay Sapphire's is the official navy-and-gem wordmark, saved
 * as flat RGB with the checker squares as actual pixels. Throwing it away sent
 * the product to the PAID gpt-image-2 tier for no reason.
 *
 * The checker is exactly two neutral tones, so key those two and nothing else.
 * Keying every light neutral would eat a white counter inside a letter, or a
 * white-on-dark mark entirely; a tolerance around the two measured tones will
 * not. Anything left is the mark, and the transparent branch of analyzeLogo
 * then plates it correctly (white behind dark ink, charcoal behind light).
 *
 * Applied globally rather than flooded from the border on purpose: the checker
 * also fills the enclosed counters of B, O, A, P, R, which a border flood can
 * never reach.
 */
function stripCheckerboard(logo: import("@napi-rs/canvas").Image): Buffer {
  const w = logo.width;
  const h = logo.height;
  const c = createCanvas(w, h);
  const cctx = c.getContext("2d");
  cctx.drawImage(logo, 0, 0);
  const img = cctx.getImageData(0, 0, w, h);
  const d = img.data;

  // The two dominant neutral-light tones ARE the checker.
  const hist = new Map<number, number>();
  for (let i = 0; i + 3 < d.length; i += 4) {
    if (d[i + 3] < 250) continue;
    const mx = Math.max(d[i], d[i + 1], d[i + 2]);
    const mn = Math.min(d[i], d[i + 1], d[i + 2]);
    if (mx - mn > 14 || mn < 180) continue;
    const k = (d[i] >> 2) << 2;
    hist.set(k, (hist.get(k) ?? 0) + 1);
  }
  const tones = [...hist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => k);
  if (!tones.length) return c.toBuffer("image/png");

  const TOL = 10;
  for (let i = 0; i + 3 < d.length; i += 4) {
    if (d[i + 3] < 250) continue;
    const mx = Math.max(d[i], d[i + 1], d[i + 2]);
    const mn = Math.min(d[i], d[i + 1], d[i + 2]);
    if (mx - mn > 14) continue;
    if (tones.some((t) => Math.abs(d[i] - t) <= TOL)) d[i + 3] = 0;
  }
  cctx.putImageData(img, 0, 0);
  return c.toBuffer("image/png");
}

export async function composeBrandSlide(logoBuf: Buffer): Promise<Buffer> {
  const SIZE = 1024;
  const canvas = createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext("2d");

  let logo = await loadImage(sanitizePngForCanvas(logoBuf));
  if (looksLikeCheckerboard(logo)) logo = await loadImage(stripCheckerboard(logo));

  // Trim the border, and refuse anything that can't sit on white. Throwing is
  // the signal: generateBrandSlide catches it and falls through to the AI path.
  const { sx, sy, sw, sh, onWhite } = analyzeLogo(logo);
  if (!onWhite) throw new Error("logo does not read on a white plate");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, SIZE, SIZE);

  // Fit the TRIMMED logo inside the canvas, preserving aspect ratio. Wide
  // wordmarks hit the width cap; tall marks hit the height cap.
  //
  // The width cap is generous because a wordmark has no other way to fill a
  // square. Bombay Sapphire's is 5.6:1, so at the old 62% it rendered 635px
  // wide and 113px tall — a thin strip marooned in the middle of 1024px of
  // white. The height cap is what keeps a tall mark from crowding the frame,
  // and it is unchanged.
  const maxW = SIZE * 0.78;
  const maxH = SIZE * 0.48;
  const scale = Math.min(maxW / sw, maxH / sh);
  const w = sw * scale;
  const h = sh * scale;
  ctx.drawImage(logo, sx, sy, sw, sh, (SIZE - w) / 2, (SIZE - h) / 2, w, h);

  // NO DrinkBring badge here on purpose. This slide's whole subject is the
  // PRODUCER's mark, and stamping ours in the corner reads as two competing
  // logos on one plate — the studio and scene slides already carry the shop
  // badge, so the set is branded without it.
  return canvas.toBuffer("image/png");
}

/**
 * Typographic brand card — the fallback when no clean logo exists (the common
 * case for small wineries/châteaux, which don't publish a transparent wordmark).
 * Renders the brand (or product) name in an elegant serif on a warm off-white
 * plate, framed by two short brand-gold rules, with the DrinkBring badge in the
 * corner. Guarantees the Марка tile always fills with something correct and
 * on-brand instead of staying empty. Auto-fits the name to ≤2 lines.
 */
async function composeBrandNameSlide(label: string): Promise<Buffer> {
  const SIZE = 1024;
  const canvas = createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext("2d");

  // Warm off-white plate (matches the premium/cognac brand direction).
  ctx.fillStyle = "#f6f1e8";
  ctx.fillRect(0, 0, SIZE, SIZE);

  const family = ensureFont() ? FONT_FAMILY : "serif";
  const name = label.trim().replace(/\s+/g, " ");
  const maxWidth = SIZE * 0.78;

  // Shrink the type until the name fits in ≤2 lines within maxWidth.
  let fontSize = 148;
  let lines: string[] = [name];
  for (; fontSize >= 46; fontSize -= 4) {
    ctx.font = `600 ${fontSize}px "${family}"`;
    lines = wrapToWidth(ctx, name, maxWidth);
    if (lines.length <= 2 && lines.every((l) => ctx.measureText(l).width <= maxWidth)) break;
  }
  ctx.font = `600 ${fontSize}px "${family}"`;

  const lineH = fontSize * 1.08;
  const blockH = lines.length * lineH;
  const cy = SIZE / 2;

  // Short brand-gold rule above and below the name.
  const rule = (y: number) => {
    ctx.strokeStyle = BRASS;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(SIZE / 2 - 78, y);
    ctx.lineTo(SIZE / 2 + 78, y);
    ctx.stroke();
  };
  rule(cy - blockH / 2 - fontSize * 0.42);
  rule(cy + blockH / 2 + fontSize * 0.30);

  // Brand name.
  ctx.fillStyle = "#1c1b19";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const startY = cy - blockH / 2 + lineH / 2;
  lines.forEach((l, i) => ctx.fillText(l, SIZE / 2, startY + i * lineH));

  // NO DrinkBring badge here, on purpose — see generateBrandSlide.
  return canvas.toBuffer("image/png");
}

/** Magic-byte MIME sniff for the vision gate's data URL. */
function sniffMime(buf: Buffer): string {
  if (buf.length < 4) return "";
  if (buf[0] === 0x89 && buf[1] === 0x50) return "image/png";
  if (buf[0] === 0xff && buf[1] === 0xd8) return "image/jpeg";
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return "image/gif";
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return "image/webp";
  return buf.subarray(0, 256).toString("utf8").trimStart().startsWith("<") ? "image/svg+xml" : "";
}

/**
 * Vision gate for a found "logo": image search (now that SerpAPI is keyed,
 * especially) returns junk for obscure brands — a movie poster came back for
 * "Domaine Guillaman". Ask gpt-4o-mini whether it's actually a logo/wordmark and
 * not a poster, photo, chart, or a clearly different company. Rejecting sends the
 * slide to the typographic brand card instead.
 *
 * FAILS CLOSED with no gate (no OPENAI_API_KEY): an un-vetted scraped image is
 * exactly how an Xbox logo got cached as „Belvedere" — the search returns a wrong
 * image and, with the gate disabled, nothing catches it before it's written to
 * the per-brand cache and shown on every product of that brand. A keyless env
 * (e.g. a preview deploy where OPENAI_API_KEY is Production-scoped) therefore
 * gets the typographic card, which is always correct. Only a non-raster SVG still
 * passes ungated — it's usually a genuine vector logo and vision can't read it
 * anyway. A configured gate that ERRORS also falls closed. ~$0.001 / ~1-2s.
 */
async function isUsableLogo(buf: Buffer, brand: string): Promise<boolean> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return false;
  const mime = sniffMime(buf);
  if (mime !== "image/png" && mime !== "image/jpeg" && mime !== "image/webp" && mime !== "image/gif") {
    return true; // SVG/unknown — pass through (typically a real vector logo)
  }
  const dataUrl = `data:${mime};base64,${buf.toString("base64")}`;
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        max_tokens: 3,
        temperature: 0,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text:
                  `This is supposed to be the brand logo or wordmark of the drinks brand "${brand}". ` +
                  `Answer "yes" if it is a logo, wordmark, emblem, or brand label on a plain background. ` +
                  `Answer "no" if it is instead a movie or product poster, a photograph of people/scenery/a bottle, ` +
                  `a screenshot, a chart, or clearly the logo of a DIFFERENT company than "${brand}". ` +
                  `Reply with ONLY "yes" or "no".`,
              },
              { type: "image_url", image_url: { url: dataUrl, detail: "low" } },
            ],
          },
        ],
      }),
    });
    if (!res.ok) {
      console.warn(`logo gate: OpenAI answered ${res.status} — falling back to the brand card`);
      return false; // configured but broken → never pass an unchecked image through
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const ans = (data?.choices?.[0]?.message?.content ?? "").trim().toLowerCase();
    return !ans.startsWith("n"); // only a clear "no" rejects
  } catch {
    return false; // ditto — the typographic card beats a wrong image
  }
}

/** `paid` marks a slide that spent an AI render (the gpt-image-2 brand-mark
 *  extraction), so the route meters it like the clean/scene slides. */
export type BrandSlideResult = { url: string; paid?: boolean } | { error: string };

/** Prompt to lift the real brand mark off the product's own label — the wordmark
 *  and any emblem/crest — onto a clean white card. Passing the known brand name
 *  keeps the lettering faithful; the exclusion list stops the vintage/volume/ABV
 *  small print (and the bottle itself) from coming along. */
function brandMarkPrompt(brand: string): string {
  return (
    `Reproduce ONLY the front-label branding of this drink as a clean brand logo card. ` +
    `Extract the "${brand}" brand-name wordmark and its illustrated emblem or crest (if the label has one), ` +
    `exactly as printed on the label — identical typography, identical illustration, identical spelling. ` +
    `Do NOT change, translate, or invent any text. Do NOT include any vintage year, volume, ABV, appellation, ` +
    `grape variety, or other small print — only the brand wordmark and its emblem. ` +
    `Present it large, flat, front-on, horizontally centered on a plain pure white background. ` +
    `Do NOT show the bottle, cork, or glass. Square 1:1, crisp, high-contrast.`
  );
}

/**
 * Code-level producer/brand label from a product listing, for the typographic
 * card when the LLM brand-extract is unavailable (e.g. no ANTHROPIC_API_KEY on
 * prod). The catalog sheet is "Producer - Variety/Descriptor", so the producer
 * is the part before the first spaced dash; then trim trailing volume/ABV noise
 * so "Le Petit Balthazar - Viognier & Sauvignon blanc" → "Le Petit Balthazar".
 */
function deriveBrandLabel(productName: string): string {
  let s = productName.trim();
  const parts = s.split(/\s+[-–—]\s+/);
  if (parts.length > 1 && parts[0].trim().length >= 2) s = parts[0].trim();
  s = s
    .replace(/\b\d+([.,]\d+)?\s*(ml|cl|l|л|мл|сл)\b/gi, "")
    .replace(/\b\d+([.,]\d+)?\s*%/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return s || productName.trim();
}

/** Upload composed PNG bytes to the brand slide's storage key, cache-busted. */
async function uploadBrandPng(buf: Buffer, storageKeyBase: string): Promise<BrandSlideResult> {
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

/** Object-key base shared by every product of one brand. */
function brandSlideKey(brand: string): string {
  const slug = brand
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug ? `catalog/brands/${slug}` : "";
}

/** The brand's already-rendered slide, or null. Exact filename match — Storage
 *  `search` is a substring filter, so "chivas" alone would hit "chivas-regal". */
async function existingBrandSlide(keyBase: string): Promise<string | null> {
  const sb = getSupabaseAdminClient();
  if (!sb) return null;
  const slash = keyBase.lastIndexOf("/");
  const dir = keyBase.slice(0, slash);
  const file = `${keyBase.slice(slash + 1)}.png`;
  const { data, error } = await sb.storage.from(MEDIA_BUCKET).list(dir, { search: file });
  if (error || !data?.some((f) => f.name === file)) return null;
  return sb.storage.from(MEDIA_BUCKET).getPublicUrl(`${keyBase}.png`).data.publicUrl;
}

/**
 * Brand slide, best-to-safest:
 *   1. A real standalone logo (Brandfetch/image search), vision-gated, and only
 *      if it reads on white — best for brands that publish a clean wordmark.
 *   2. Else, if we have the product's own photo, lift the REAL brand mark off its
 *      label with gpt-image-2 (the "Le Petit Balthazar" wordmark + crowned emblem
 *      on white) — the faithful choice for small wineries with no standalone
 *      logo. Marked `paid` (one AI render) so the route meters it.
 *   3. Else a typographic brand card so the Марка tile still fills.
 * Only errors when there's no brand/product name at all.
 *
 * ONE BRAND, ONE SLIDE. Tiers 1 and 2 write to a brand-scoped key, so the first
 * Johnnie Walker product pays for the render and the other 27 read it back for
 * free. Tier 3 stays per-product on purpose: it fires when this product had no
 * photo to lift a mark from, and caching that would lock the whole brand out of
 * a real mark that the next product could still produce. `fresh` skips the read
 * (not the write) so an operator who supplies their own reference photo can
 * replace a brand's slide instead of being handed the cached one forever.
 *
 * NO DrinkBring badge on any of the three paths. This slide's whole subject is
 * the PRODUCER's mark, so stamping ours in the corner reads as two competing
 * logos on one plate. The studio and scene slides carry the shop badge, so the
 * set is branded without it. (Re-added by accident in #59's badge refactor,
 * which consolidated all three call sites including this one.)
 */
export async function generateBrandSlide(
  productName: string,
  storageKeyBase: string,
  refImageUrl?: string,
  opts: { fresh?: boolean } = {},
): Promise<BrandSlideResult> {
  const brand = await extractBrandName(productName);
  // Label: LLM brand, else code-derived producer ("Le Petit Balthazar", not the
  // whole "… - Viognier & Sauvignon blanc" listing).
  const label = brand || deriveBrandLabel(productName);

  // Only the LLM-resolved brand is a safe shared key. The code-derived label
  // keeps the edition ("Johnnie Walker Black Label"), so it would split one
  // brand across many keys — harmless, but it saves nothing.
  const shared = brand ? brandSlideKey(brand) : "";
  if (shared && !opts.fresh) {
    const hit = await existingBrandSlide(shared);
    if (hit) return { url: `${hit}?v=${Date.now()}` };
  }
  const goodKey = shared || storageKeyBase;

  // 1. Real standalone logo — only if the vision gate agrees it's this brand's
  //    logo (not a movie poster / photo / different company).
  if (brand) {
    const logo = await fetchBrandLogo(brand);
    if (logo && (await isUsableLogo(logo, brand))) {
      try {
        return await uploadBrandPng(await composeBrandSlide(logo), goodKey);
      } catch {
        // checkerboard / not-on-white / compose failure → fall through
      }
    }
  }

  // 2. Lift the real brand mark off the product's own label.
  if (refImageUrl && label) {
    const g = await generateImageFromRef(brandMarkPrompt(label), goodKey, refImageUrl);
    if ("url" in g) return { url: g.url, paid: true };
  }

  // 3. Typographic brand card fallback — per-product, never cached per brand.
  if (!label) return { error: "не разпознах марката" };
  try {
    return await uploadBrandPng(await composeBrandNameSlide(label), storageKeyBase);
  } catch (e) {
    return { error: `композиране на марка пропадна: ${(e as Error).message}` };
  }
}
