/**
 * Offer-post brand layer.
 *
 * An AI model (kie.ai by default, gpt-image-2 when switched, see
 * image-ai-provider.ts) renders a CLEAN scene from the real product photo (bottle +
 * setting, no text). We composite the rest ourselves in code so the offer post is always
 * on-brand and correct:
 *   - the DrinkBring badge (top-left, clipped to a circle)
 *   - a discount badge in one of three picked styles (corner ribbon / minimal /
 *     starburst), drawn top-right
 *   - the product name, struck old price + new price, and a CTA pill (bottom-right)
 *   - a soft bottom scrim so the white type reads on any scene
 *
 * Text is baked with the real brand font (Unbounded, Cyrillic-capable) instead of
 * the model's lettering, so every offer post is razor-sharp, correctly spelled,
 * and identical every time — and the −XX% is computed from the product's real
 * price, never typed by hand. Verified against real Beluga renders before wiring.
 */
import { createCanvas, loadImage, GlobalFonts, type SKRSContext2D } from "@napi-rs/canvas";
import path from "node:path";
import fs from "node:fs";
import { sanitizePngForCanvas } from "@/lib/png-sanitize";

const FONT_PATH = path.join(process.cwd(), "src/assets/fonts/Unbounded.ttf");
const LOGO_PATH = path.join(process.cwd(), "public/brand/drinkbring-logo.png");
const FONT = "Unbounded";

export type BadgeStyle = "ribbon" | "min" | "star";
export type BadgeTone = "brand" | "gold" | "urgent";

/** The three badge styles Frina picked, plus their default tone. */
export const OFFER_BADGES: { id: BadgeStyle; tone: BadgeTone }[] = [
  { id: "ribbon", tone: "brand" },
  { id: "min", tone: "brand" },
  { id: "star", tone: "urgent" },
];

const TONES: Record<BadgeTone, { a: string; b: string; c: string; ink: string }> = {
  brand: { a: "#e0623a", b: "#c2410c", c: "#9a3412", ink: "#ffffff" },
  gold: { a: "#e4ba64", b: "#c2921f", c: "#8a5f14", ink: "#3a2408" },
  urgent: { a: "#fb5a75", b: "#be123c", c: "#9f1239", ink: "#ffffff" },
};

let fontRegistered = false;
function ensureFont(): boolean {
  if (fontRegistered) return true;
  try {
    if (fs.existsSync(FONT_PATH)) {
      GlobalFonts.registerFromPath(FONT_PATH, FONT);
      fontRegistered = true;
    }
  } catch {
    // never block a render over a missing font — canvas falls back to a default
  }
  return fontRegistered;
}

/** Bulgarian money: comma decimal, no thousands sep at these magnitudes. */
function bg(n: number): string {
  return n.toFixed(2).replace(".", ",");
}

export type OfferComputed = {
  oldStr: string; // "56,24"
  newStr: string; // "40,00 €"
  pctStr: string; // "−29%"
  saveStr: string; // "спести 16 €"
  pct: number;
};

/** Derive the badge figures from the product's real prices. Returns null when
 *  there is no genuine discount (new >= old), so the caller can refuse to make
 *  an "offer" that isn't one. */
export function computeOffer(oldPrice: number, newPrice: number): OfferComputed | null {
  if (!(oldPrice > 0) || !(newPrice > 0) || newPrice >= oldPrice) return null;
  const pct = Math.round((1 - newPrice / oldPrice) * 100);
  const save = Math.round(oldPrice - newPrice);
  return {
    oldStr: bg(oldPrice),
    newStr: `${bg(newPrice)} €`,
    pctStr: `−${pct}%`,
    saveStr: `спести ${save} €`,
    pct,
  };
}

function roundRect(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawRibbon(ctx: SKRSContext2D, W: number, t: (typeof TONES)[BadgeTone], o: OfferComputed) {
  const cx = W * 0.845, cy = W * 0.155, len = W * 0.66, h = W * 0.094;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(Math.PI / 4);
  const g = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
  g.addColorStop(0, t.a);
  g.addColorStop(1, t.b);
  ctx.shadowColor = "rgba(0,0,0,.34)";
  ctx.shadowBlur = W * 0.018;
  ctx.shadowOffsetY = W * 0.008;
  ctx.fillStyle = g;
  ctx.fillRect(-len / 2, -h / 2, len, h);
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillStyle = t.ink;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${Math.round(W * 0.044)}px ${FONT}`;
  ctx.fillText(o.pctStr, 0, W * 0.003);
  ctx.restore();
}

function drawMinimal(ctx: SKRSContext2D, W: number, t: (typeof TONES)[BadgeTone], o: OfferComputed) {
  const padX = W * 0.03, gap = W * 0.022, pillH = W * 0.112;
  ctx.font = `800 ${Math.round(W * 0.058)}px ${FONT}`;
  const pctW = ctx.measureText(o.pctStr).width;
  ctx.font = `700 ${Math.round(W * 0.023)}px ${FONT}`;
  const l1 = "ОТСТЪПКА", l2 = o.saveStr;
  const colW = Math.max(ctx.measureText(l1).width, ctx.measureText(l2).width);
  const pillW = pctW + gap + colW + padX * 2;
  const px = W - pillW - W * 0.045, py = W * 0.045;
  ctx.shadowColor = "rgba(0,0,0,.3)";
  ctx.shadowBlur = W * 0.02;
  ctx.shadowOffsetY = W * 0.008;
  roundRect(ctx, px, py, pillW, pillH, W * 0.026);
  ctx.fillStyle = "rgba(255,255,255,.96)";
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillStyle = t.b;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `800 ${Math.round(W * 0.058)}px ${FONT}`;
  ctx.fillText(o.pctStr, px + padX, py + pillH / 2);
  const colX = px + padX + pctW + gap;
  ctx.textBaseline = "alphabetic";
  ctx.font = `700 ${Math.round(W * 0.021)}px ${FONT}`;
  ctx.fillStyle = "#8a8172";
  ctx.fillText(l1, colX, py + pillH * 0.44);
  ctx.fillStyle = "#6a6256";
  ctx.fillText(l2, colX, py + pillH * 0.44 + W * 0.026);
}

function drawStar(ctx: SKRSContext2D, W: number, t: (typeof TONES)[BadgeTone], o: OfferComputed) {
  const cx = W - W * 0.15, cy = W * 0.15, oR = W * 0.132, iR = W * 0.107;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  for (let i = 0; i < 32; i++) {
    const rad = i % 2 ? iR : oR;
    const a = (Math.PI * i) / 16 - Math.PI / 2;
    const x = rad * Math.cos(a), y = rad * Math.sin(a);
    if (i) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  }
  ctx.closePath();
  const g = ctx.createRadialGradient(-oR * 0.25, -oR * 0.3, oR * 0.2, 0, 0, oR);
  g.addColorStop(0, t.a);
  g.addColorStop(0.6, t.b);
  g.addColorStop(1, t.c);
  ctx.shadowColor = "rgba(0,0,0,.4)";
  ctx.shadowBlur = W * 0.02;
  ctx.shadowOffsetY = W * 0.008;
  ctx.fillStyle = g;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.lineWidth = W * 0.0025;
  ctx.strokeStyle = "rgba(255,255,255,.55)";
  ctx.stroke();
  ctx.rotate((-6 * Math.PI) / 180);
  ctx.fillStyle = t.ink;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${Math.round(W * 0.02)}px ${FONT}`;
  ctx.fillText("ОТСТЪПКА", 0, -W * 0.032);
  ctx.font = `700 ${Math.round(W * 0.073)}px ${FONT}`;
  ctx.fillText(o.pctStr, 0, W * 0.01);
  ctx.restore();
}

const DRAWERS: Record<BadgeStyle, typeof drawRibbon> = {
  ribbon: drawRibbon,
  min: drawMinimal,
  star: drawStar,
};

export type OfferParams = {
  name: string;
  offer: OfferComputed;
  badge: BadgeStyle;
  tone?: BadgeTone;
  overline?: string;
  cta?: string;
};

/**
 * Composite the offer brand layer onto a generated 1:1 scene.
 * @param sceneBuf PNG/JPEG bytes of the gpt-image-2 scene (bottle, no text)
 * @returns PNG buffer of the finished offer post
 */
export async function composeOfferPost(sceneBuf: Buffer, params: OfferParams): Promise<Buffer> {
  const W = 1080, H = 1080;
  ensureFont();
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");

  // scene, cover-fit. Sanitise first: gpt-image-2 PNGs carry a C2PA `caBX` chunk
  // the pinned @napi-rs/canvas decoder rejects, which would throw the composite.
  const bgImg = await loadImage(sanitizePngForCanvas(sceneBuf));
  const sc = Math.max(W / bgImg.width, H / bgImg.height);
  ctx.drawImage(bgImg, (W - bgImg.width * sc) / 2, (H - bgImg.height * sc) / 2, bgImg.width * sc, bgImg.height * sc);

  // bottom scrim for type legibility
  const gr = ctx.createLinearGradient(0, H * 0.5, 0, H);
  gr.addColorStop(0, "rgba(10,6,4,0)");
  gr.addColorStop(1, "rgba(10,6,4,0.5)");
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, W, H);

  // DrinkBring badge, top-left, clipped to a circle (drops the PNG's square corners)
  try {
    if (fs.existsSync(LOGO_PATH)) {
      const logo = await loadImage(LOGO_PATH);
      const ls = W * 0.13, lx = W * 0.045, ly = W * 0.045, r = ls / 2;
      ctx.save();
      ctx.beginPath();
      ctx.arc(lx + r, ly + r, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(logo, lx, ly, ls, ls);
      ctx.restore();
    }
  } catch {
    // badge is optional, never fail the post over it
  }

  const o = params.offer;
  const rightX = W - W * 0.06;

  // CTA pill (bottom-right)
  const ctaTxt = params.cta ?? "Поръчай сега";
  ctx.font = `700 ${Math.round(W * 0.026)}px ${FONT}`;
  const ctaW = ctx.measureText(ctaTxt).width + W * 0.05, ctaH = W * 0.062;
  const ctaX = rightX - ctaW, ctaY = H - W * 0.06 - ctaH;
  ctx.shadowColor = "rgba(0,0,0,.28)";
  ctx.shadowBlur = W * 0.014;
  ctx.shadowOffsetY = W * 0.005;
  roundRect(ctx, ctaX, ctaY, ctaW, ctaH, ctaH / 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillStyle = "#9a3412";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(ctaTxt, ctaX + ctaW / 2, ctaY + ctaH / 2 + W * 0.002);

  // price row: struck old + big new
  const py = ctaY - W * 0.03;
  ctx.textAlign = "right";
  ctx.textBaseline = "alphabetic";
  ctx.font = `700 ${Math.round(W * 0.072)}px ${FONT}`;
  ctx.fillStyle = "#ffffff";
  ctx.fillText(o.newStr, rightX, py);
  const newW = ctx.measureText(o.newStr).width;
  ctx.font = `700 ${Math.round(W * 0.03)}px ${FONT}`;
  ctx.fillStyle = "#e9c3ad";
  const oldX = rightX - newW - W * 0.02;
  ctx.fillText(o.oldStr, oldX, py - W * 0.006);
  const oldW = ctx.measureText(o.oldStr).width;
  ctx.strokeStyle = "#e9c3ad";
  ctx.lineWidth = W * 0.003;
  ctx.beginPath();
  ctx.moveTo(oldX - oldW, py - W * 0.016);
  ctx.lineTo(oldX, py - W * 0.016);
  ctx.stroke();

  // product name (shrink to fit the right ~62% so it never crosses the bottle)
  const ny = py - W * 0.072 - W * 0.028;
  const maxNameW = W * 0.62;
  let nameSize = 0.056;
  for (; nameSize >= 0.036; nameSize -= 0.003) {
    ctx.font = `700 ${Math.round(W * nameSize)}px ${FONT}`;
    if (ctx.measureText(params.name).width <= maxNameW) break;
  }
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "right";
  ctx.fillText(params.name, rightX, ny);

  // overline
  const oy = ny - W * nameSize - W * 0.02;
  ctx.fillStyle = "#f6c98a";
  ctx.font = `700 ${Math.round(W * 0.023)}px ${FONT}`;
  ctx.fillText((params.overline ?? "Само тази седмица").toUpperCase(), rightX, oy);

  // discount badge (top-right)
  const tone = TONES[params.tone ?? OFFER_BADGES.find((b) => b.id === params.badge)?.tone ?? "brand"];
  DRAWERS[params.badge](ctx, W, tone, o);

  return canvas.toBuffer("image/png");
}

/* ---------------------------------------------------------------------------
   The other three post styles (no discount badge). Same real-photo recipe:
   the AI renders the scene FROM the product photo, we bake the brand layer.
--------------------------------------------------------------------------- */

export type PostStyle = "vitrina" | "scena" | "oferta" | "razkaz";

async function drawSceneBg(ctx: SKRSContext2D, W: number, H: number, buf: Buffer) {
  const bg = await loadImage(sanitizePngForCanvas(buf));
  const sc = Math.max(W / bg.width, H / bg.height);
  ctx.drawImage(bg, (W - bg.width * sc) / 2, (H - bg.height * sc) / 2, bg.width * sc, bg.height * sc);
}

async function drawLogo(ctx: SKRSContext2D, W: number, corner: "tl" | "tr") {
  try {
    if (fs.existsSync(LOGO_PATH)) {
      const l = await loadImage(LOGO_PATH);
      const ls = W * 0.13, m = W * 0.045, r = ls / 2;
      const lx = corner === "tr" ? W - ls - m : m, ly = m;
      ctx.save();
      ctx.beginPath();
      ctx.arc(lx + r, ly + r, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(l, lx, ly, ls, ls);
      ctx.restore();
    }
  } catch {
    // badge optional
  }
}

function drawScrim(ctx: SKRSContext2D, W: number, H: number, dark: boolean) {
  const g = ctx.createLinearGradient(0, H * 0.5, 0, H);
  if (dark) {
    g.addColorStop(0, "rgba(8,5,3,0)");
    g.addColorStop(1, "rgba(8,5,3,0.62)");
  } else {
    g.addColorStop(0, "rgba(246,243,238,0)");
    g.addColorStop(1, "rgba(246,243,238,0.72)");
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

function wrapLines(ctx: SKRSContext2D, text: string, maxW: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const tr = cur ? `${cur} ${w}` : w;
    if (!cur || ctx.measureText(tr).width <= maxW) cur = tr;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

export type PostParams = {
  style: PostStyle;
  name: string;
  /** oferta only */
  offer?: OfferComputed;
  badge?: BadgeStyle;
  tone?: BadgeTone;
  /** vitrina */
  priceStr?: string;
  subStr?: string;
  /** scena / razkaz on-image headline (kept short) */
  headline?: string;
  overline?: string;
  cta?: string;
};

async function composeStudioPost(sceneBuf: Buffer, p: PostParams): Promise<Buffer> {
  const W = 1080, H = 1080;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await drawSceneBg(ctx, W, H, sceneBuf);
  drawScrim(ctx, W, H, false); // bright: light scrim, dark ink text
  await drawLogo(ctx, W, "tr");

  ctx.fillStyle = "#c2410c";
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.font = `700 ${Math.round(W * 0.022)}px ${FONT}`;
  ctx.fillText((p.overline ?? "Ново в DrinkBring").toUpperCase(), W * 0.06, W * 0.1);

  ctx.fillStyle = "#17140f";
  ctx.font = `700 ${Math.round(W * 0.055)}px ${FONT}`;
  ctx.fillText(p.name, W * 0.06, H - W * 0.1);
  if (p.subStr) {
    ctx.fillStyle = "#5a5348";
    ctx.font = `700 ${Math.round(W * 0.02)}px ${FONT}`;
    ctx.fillText(p.subStr.toUpperCase(), W * 0.06, H - W * 0.065);
  }
  ctx.textAlign = "right";
  if (p.priceStr) {
    ctx.fillStyle = "#c2410c";
    ctx.font = `700 ${Math.round(W * 0.052)}px ${FONT}`;
    ctx.fillText(p.priceStr, W - W * 0.06, H - W * 0.1);
  }
  ctx.fillStyle = "#17140f";
  ctx.font = `700 ${Math.round(W * 0.02)}px ${FONT}`;
  ctx.fillText((p.cta ?? "Виж в магазина →").toUpperCase(), W - W * 0.06, H - W * 0.065);

  return canvas.toBuffer("image/png");
}

async function composeScenePost(sceneBuf: Buffer, p: PostParams): Promise<Buffer> {
  const W = 1080, H = 1080;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await drawSceneBg(ctx, W, H, sceneBuf);
  drawScrim(ctx, W, H, true);
  await drawLogo(ctx, W, "tr");

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#ffffff";
  ctx.font = `700 ${Math.round(W * 0.052)}px ${FONT}`;
  const lines = wrapLines(ctx, p.headline || p.name, W * 0.72).slice(0, 2);
  let y = H - W * 0.11 - (lines.length - 1) * W * 0.058;
  for (const ln of lines) {
    ctx.fillText(ln, W * 0.06, y);
    y += W * 0.058;
  }
  ctx.fillStyle = "#dbe6ee";
  ctx.font = `700 ${Math.round(W * 0.021)}px ${FONT}`;
  ctx.fillText(p.name.toUpperCase(), W * 0.06, H - W * 0.06);

  return canvas.toBuffer("image/png");
}

async function composeStoryPost(sceneBuf: Buffer, p: PostParams): Promise<Buffer> {
  const W = 1080, H = 1080;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await drawSceneBg(ctx, W, H, sceneBuf);
  drawScrim(ctx, W, H, true);
  await drawLogo(ctx, W, "tl");

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#f4ead8";
  ctx.font = `700 ${Math.round(W * 0.056)}px ${FONT}`;
  const lines = wrapLines(ctx, p.headline || p.name, W * 0.7).slice(0, 2);
  let y = H - W * 0.12 - (lines.length - 1) * W * 0.062;
  for (const ln of lines) {
    ctx.fillText(ln, W * 0.06, y);
    y += W * 0.062;
  }
  ctx.fillStyle = "#cbb99e";
  ctx.font = `700 ${Math.round(W * 0.02)}px ${FONT}`;
  ctx.fillText(p.name.toUpperCase(), W * 0.06, H - W * 0.065);
  ctx.textAlign = "right";
  ctx.fillStyle = "#e0623a";
  ctx.fillText((p.cta ?? "Открий →").toUpperCase(), W - W * 0.06, H - W * 0.065);

  return canvas.toBuffer("image/png");
}

/** Dispatch to the right brand layer for a post style. */
export async function composePost(sceneBuf: Buffer, p: PostParams): Promise<Buffer> {
  switch (p.style) {
    case "oferta":
      if (!p.offer || !p.badge) throw new Error("oferta needs offer + badge");
      return composeOfferPost(sceneBuf, {
        name: p.name,
        offer: p.offer,
        badge: p.badge,
        tone: p.tone,
        overline: p.overline,
        cta: p.cta,
      });
    case "scena":
      return composeScenePost(sceneBuf, p);
    case "razkaz":
      return composeStoryPost(sceneBuf, p);
    case "vitrina":
    default:
      return composeStudioPost(sceneBuf, p);
  }
}
