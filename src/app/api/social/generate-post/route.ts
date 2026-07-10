/**
 * POST /api/social/generate-post  →  { ok, url, post_ids, style, pct? }
 *
 * Generates a real social post from a product's actual photo, in one of four
 * styles. Same recipe for all of them, keeping the label intact:
 *   1. gpt-image-2 /edits renders the style's scene FROM the real bottle photo
 *      (label locked, no hallucination).
 *   2. The code brand layer (lib/social-offer-image → composePost) bakes on the
 *      DrinkBring badge + the style's text (name / headline / price / CTA, and for
 *      „оферта" the picked −XX% badge). Runs as the generateImageFromRef transform,
 *      so the finished post is what gets uploaded.
 *   3. One draft per channel is created, ready for the normal „Одобри" flow.
 *
 * „оферта" additionally requires a real markdown (price → discount_price) and a
 * badge style; the other three styles work on any product with a photo.
 */
import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { generateImageFromRef } from "@/lib/social-image";
import {
  composePost,
  computeOffer,
  type PostStyle,
  type BadgeStyle,
  type BadgeTone,
} from "@/lib/social-offer-image";
import { logActivity } from "@/lib/activity-log";
import { canAfford, insufficientCredits, recordUsage } from "@/lib/credits";
import { costOf } from "@/lib/credits/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const CHANNELS = new Set(["facebook", "instagram", "tiktok"]);
const STYLES = new Set<PostStyle>(["vitrina", "scena", "oferta", "razkaz"]);
const BADGES = new Set<BadgeStyle>(["ribbon", "min", "star"]);
const TONES = new Set<BadgeTone>(["brand", "gold", "urgent"]);

const CONSIST =
  " Keep the bottle's exact shape, liquid colour and the EXACT label artwork, logo and text identical to the " +
  "reference — do not alter, translate, redraw or invent any text or logo. Remove any round sticker or watermark " +
  "from the product. Photorealistic, square 1:1, no added text, no captions, no watermarks, no people, no extra bottles.";

/** Category → a lifestyle setting for the „Сцена" style (loose, fallback generic). */
function sceneSetting(category: string | null): string {
  const c = (category ?? "").toLowerCase();
  if (c.includes("водка")) return "a sleek icy tablescape with crushed clear ice, cold frost vapour and condensation, cool blue-white light";
  if (c.includes("джин") || c.includes("gin")) return "a fresh botanical scene with juniper, citrus and herbs on a light marble surface, bright airy daylight";
  if (c.includes("уиски") || c.includes("бърбън") || c.includes("whisk")) return "a moody premium whisky bar, dark polished wood, warm amber backlight, soft golden bokeh";
  if (c.includes("ром") || c.includes("rum")) return "a warm tropical tiki bar, weathered wood, golden sunset light, hints of lime and sugar cane";
  if (c.includes("коняк") || c.includes("бренди") || c.includes("cognac")) return "a warm leather lounge, mahogany side table, soft golden lamp light, refined and cozy";
  if (c.includes("вино") || c.includes("wine")) return "a rustic slate surface with scattered grapes and soft daylight, elegant and fresh";
  return "a premium bar setting with warm cinematic light and soft bokeh";
}

function buildScenePrompt(style: PostStyle, category: string | null): string {
  const take = "Take the product bottle from the reference image and place it standing";
  switch (style) {
    case "vitrina":
      return `${take}, centred, in a bright premium studio: a seamless soft warm-white to pale grey gradient backdrop, gentle diffused top light, a clean soft reflection beneath the bottle, generous negative space, an airy minimal luxury-catalogue look.${CONSIST}`;
    case "scena":
      return `${take}, centred, in ${sceneSetting(category)}, shallow depth of field with a softly blurred background, premium and aspirational.${CONSIST}`;
    case "razkaz":
      return `${take}, centred, in a dark cinematic bar at night: a near-black warm background, a single dramatic side light grazing the bottle, deep shadows, a faint warm amber glow low behind, a long elegant reflection on a dark polished surface, quiet premium mood, plenty of empty dark space.${CONSIST}`;
    case "oferta":
    default:
      return `${take}, LEFT of centre, in a bold advertising studio: a deep cognac-orange to espresso gradient backdrop, a single dramatic spotlight, a glossy dark reflective tabletop, a warm rim light along the bottle edge, high contrast and punchy. Keep the TOP-RIGHT corner and the RIGHT and BOTTOM areas clean (room for a badge and text).${CONSIST}`;
  }
}

function bg(n: number): string {
  return n.toFixed(2).replace(".", ",");
}

/** First line of the caption, trimmed to a short on-image headline. */
function headlineFrom(caption: string, fallback: string): string {
  const first = caption.split("\n")[0]?.trim() ?? "";
  const h = first || fallback;
  return h.length > 46 ? `${h.slice(0, 45).trim()}…` : h;
}

type Body = {
  style?: string;
  product_id?: number | string;
  sku?: number | string;
  badge?: string;
  tone?: string;
  name?: string;
  headline?: string;
  overline?: string;
  cta?: string;
  caption?: string;
  channels?: string[];
  scheduled_at?: string | null;
};

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const style = (body.style ?? "vitrina") as PostStyle;
  if (!STYLES.has(style)) return NextResponse.json({ error: "невалиден стил" }, { status: 400 });

  const caption = (body.caption ?? "").trim();
  if (!caption) return NextResponse.json({ error: "липсва текст на публикацията" }, { status: 400 });

  const channels = Array.from(new Set((body.channels ?? []).filter((c) => CHANNELS.has(c))));
  if (channels.length === 0) return NextResponse.json({ error: "избери поне един канал" }, { status: 400 });

  let scheduled_at: string | null = null;
  if (body.scheduled_at) {
    const d = new Date(body.scheduled_at);
    if (Number.isNaN(d.getTime())) return NextResponse.json({ error: "невалиден час" }, { status: 400 });
    scheduled_at = d.toISOString();
  }

  const sb = getSupabaseAdminClient();
  if (!sb)
    return NextResponse.json({ error: "нужни са SUPABASE_SERVICE_ROLE_KEY и OPENAI_API_KEY" }, { status: 503 });

  let pq = sb.from("products").select("id, name, image, price, discount_price, category");
  if (body.product_id != null) pq = pq.eq("id", Number(body.product_id));
  else if (body.sku != null) pq = pq.eq("sku", String(body.sku));
  else return NextResponse.json({ error: "липсва продукт" }, { status: 400 });

  const { data: prod, error: prodErr } = await pq.maybeSingle();
  if (prodErr) return NextResponse.json({ error: `не заредих продукта: ${prodErr.message}` }, { status: 500 });
  const product = prod as {
    id: number;
    name: string;
    image: string | null;
    price: number | null;
    discount_price: number | null;
    category: string | null;
  } | null;
  if (!product) return NextResponse.json({ error: "продуктът не е намерен" }, { status: 404 });
  if (!product.image)
    return NextResponse.json({ error: "продуктът няма снимка — не мога да пазя точния етикет" }, { status: 422 });

  const name = (body.name ?? "").trim() || product.name;

  // Build the per-style composite params.
  let composeParams: Parameters<typeof composePost>[1];
  let pct: number | undefined;
  if (style === "oferta") {
    const badge = (body.badge ?? "ribbon") as BadgeStyle;
    if (!BADGES.has(badge)) return NextResponse.json({ error: "невалиден стил на баджа" }, { status: 400 });
    const tone = body.tone && TONES.has(body.tone as BadgeTone) ? (body.tone as BadgeTone) : undefined;
    const offer = computeOffer(Number(product.price ?? 0), Number(product.discount_price ?? 0));
    if (!offer)
      return NextResponse.json({ error: "този продукт няма реална отстъпка" }, { status: 422 });
    pct = offer.pct;
    composeParams = { style, name, offer, badge, tone, overline: body.overline, cta: body.cta };
  } else if (style === "vitrina") {
    const eff = Number(product.discount_price ?? product.price ?? 0);
    composeParams = {
      style,
      name,
      priceStr: eff > 0 ? `${bg(eff)} €` : undefined,
      subStr: product.category ?? undefined,
      overline: body.overline,
      cta: body.cta,
    };
  } else {
    // scena / razkaz — short on-image headline from the caption's first line
    composeParams = { style, name, headline: body.headline?.trim() || headlineFrom(caption, name), cta: body.cta };
  }

  const charge = costOf("social.image");
  const gate = await canAfford(charge.credits);
  if (!gate.ok) return insufficientCredits(gate);

  const key = `social/post/${product.id}-${style}`;
  const result = await generateImageFromRef(buildScenePrompt(style, product.category), key, product.image, {
    transform: (buf) => composePost(buf, composeParams),
  });
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: 502 });
  const assetUrl = result.url;

  const rows = channels.map((channel) => ({
    channel,
    caption,
    asset_url: assetUrl,
    product_id: product.id,
    status: "draft" as const,
    scheduled_at,
  }));
  const { data: inserted, error: insErr } = await sb.from("social_posts").insert(rows as never).select("id");
  if (insErr)
    return NextResponse.json(
      { ok: false, url: assetUrl, error: `изображението е готово, но черновата не се записа: ${insErr.message}` },
      { status: 500 },
    );
  const postIds = (inserted as { id: number }[] | null)?.map((r) => r.id) ?? [];

  const label = style === "oferta" ? `Оферта · ${name} (−${pct}%)` : `Пост · ${name}`;
  await logActivity({
    action: "social.image",
    entityType: "social_post",
    entityId: postIds[0] ?? product.id,
    entityLabel: label,
    status: "generated",
  });
  await recordUsage({
    action: "social.image",
    credits: charge.credits,
    rawUsd: charge.rawUsd,
    rawEur: charge.rawEur,
    entityType: "social_post",
    entityId: postIds[0] ?? product.id,
    entityLabel: label,
  });

  return NextResponse.json({ ok: true, url: assetUrl, post_ids: postIds, style, pct });
}
