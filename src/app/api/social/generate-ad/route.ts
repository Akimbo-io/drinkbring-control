/**
 * POST /api/social/generate-ad  →  { ok, url, post_ids }
 *
 * Generates a static image ad from a product's REAL photo — for ANY product,
 * discounted or not (this is the general sibling of /generate-offer, which is
 * limited to marked-down products):
 *   1. gpt-image-2 /edits builds a premium promo scene FROM the real bottle photo
 *      (label locked, no hallucination) — same engine as the catalog scene slide.
 *   2. The code brand layer (lib/social-offer-image → composeAdPost) composites
 *      the DrinkBring badge, the product name, the current price and the CTA — all
 *      in the brand font, all sharp. No discount badge, no struck price.
 *   3. One draft per selected channel is created on social_posts, ready for the
 *      normal „Одобри" publish flow. Nothing is published here.
 */
import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { generateImageFromRef } from "@/lib/social-image";
import { composeAdPost, type BadgeTone } from "@/lib/social-offer-image";
import { logActivity } from "@/lib/activity-log";
import { canAfford, insufficientCredits, recordUsage } from "@/lib/credits";
import { costOf } from "@/lib/credits/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const CHANNELS = new Set(["facebook", "instagram", "tiktok"]);
const TONES = new Set<BadgeTone>(["brand", "gold", "urgent"]);

const AD_SCENE =
  "Take the product bottle from the reference image and place it standing, LEFT of centre, in a bold premium " +
  "advertising studio: a deep cognac-orange to espresso gradient backdrop, a single dramatic spotlight, a glossy " +
  "dark reflective tabletop, a warm rim light along the bottle edge, high contrast and punchy. Keep the bottle's " +
  "exact shape, liquid colour and the EXACT label artwork, logo and text identical to the reference — do not alter, " +
  "translate, redraw or invent any text or logo. Remove any round sticker or watermark from the product. Keep the " +
  "RIGHT and BOTTOM areas clean and simple (room for a text overlay). " +
  "Photorealistic, square 1:1, no added text, no captions, no watermarks, no people, no extra bottles.";

/** Bulgarian money: comma decimal. */
function bgMoney(n: number): string {
  return `${n.toFixed(2).replace(".", ",")} €`;
}

type Body = {
  product_id?: number | string;
  sku?: number | string;
  tone?: string;
  name?: string;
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

  const tone = body.tone && TONES.has(body.tone as BadgeTone) ? (body.tone as BadgeTone) : undefined;

  const caption = (body.caption ?? "").trim();
  if (!caption) return NextResponse.json({ error: "липсва текст на публикацията" }, { status: 400 });

  const channels = Array.from(new Set((body.channels ?? []).filter((c) => CHANNELS.has(c))));
  if (channels.length === 0)
    return NextResponse.json({ error: "избери поне един канал" }, { status: 400 });

  let scheduled_at: string | null = null;
  if (body.scheduled_at) {
    const d = new Date(body.scheduled_at);
    if (Number.isNaN(d.getTime()))
      return NextResponse.json({ error: "невалиден час за насрочване" }, { status: 400 });
    scheduled_at = d.toISOString();
  }

  const sb = getSupabaseAdminClient();
  if (!sb)
    return NextResponse.json(
      { error: "нужни са SUPABASE_SERVICE_ROLE_KEY и OPENAI_API_KEY" },
      { status: 503 },
    );

  // Load the product (photo drives the scene; price drives the overlay).
  let q = sb.from("products").select("id, name, image, price, discount_price");
  if (body.product_id != null) q = q.eq("id", Number(body.product_id));
  else if (body.sku != null) q = q.eq("sku", String(body.sku));
  else return NextResponse.json({ error: "липсва продукт" }, { status: 400 });

  const { data: prod, error: prodErr } = await q.maybeSingle();
  if (prodErr) return NextResponse.json({ error: `не заредих продукта: ${prodErr.message}` }, { status: 500 });
  const product = prod as {
    id: number;
    name: string;
    image: string | null;
    price: number | null;
    discount_price: number | null;
  } | null;
  if (!product) return NextResponse.json({ error: "продуктът не е намерен" }, { status: 404 });
  if (!product.image)
    return NextResponse.json({ error: "продуктът няма снимка — не мога да пазя точния етикет" }, { status: 422 });

  // Show the effective (discounted, if any) sell price — no discount required.
  const effective = Number(product.discount_price ?? 0) > 0
    ? Number(product.discount_price)
    : Number(product.price ?? 0);
  if (!(effective > 0))
    return NextResponse.json({ error: "продуктът няма цена" }, { status: 422 });

  const name = (body.name ?? product.name ?? "").trim() || product.name;

  const charge = costOf("social.image");
  const gate = await canAfford(charge.credits);
  if (!gate.ok) return insufficientCredits(gate);

  // Generate the scene and bake the brand layer in one pass (transform runs on the
  // generated PNG before it's uploaded, so the stored asset is the finished post).
  const key = `social/ad/${product.id}`;
  const result = await generateImageFromRef(AD_SCENE, key, product.image, {
    transform: (buf) =>
      composeAdPost(buf, {
        name,
        priceStr: bgMoney(effective),
        overline: body.overline,
        cta: body.cta,
        tone,
      }),
  });
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: 502 });
  const assetUrl = result.url;

  // One draft per channel.
  const rows = channels.map((channel) => ({
    channel,
    caption,
    asset_url: assetUrl,
    product_id: product.id,
    status: "draft" as const,
    scheduled_at,
  }));
  const { data: inserted, error: insErr } = await sb
    .from("social_posts")
    .insert(rows as never)
    .select("id");
  if (insErr)
    return NextResponse.json(
      { ok: false, url: assetUrl, error: `изображението е готово, но черновата не се записа: ${insErr.message}` },
      { status: 500 },
    );
  const postIds = (inserted as { id: number }[] | null)?.map((r) => r.id) ?? [];

  await logActivity({
    action: "social.image",
    entityType: "social_post",
    entityId: postIds[0] ?? product.id,
    entityLabel: `Реклама · ${name}`,
    status: "generated",
  });
  await recordUsage({
    action: "social.image",
    credits: charge.credits,
    rawUsd: charge.rawUsd,
    rawEur: charge.rawEur,
    entityType: "social_post",
    entityId: postIds[0] ?? product.id,
    entityLabel: `Реклама · ${name}`,
  });

  return NextResponse.json({ ok: true, url: assetUrl, post_ids: postIds });
}
