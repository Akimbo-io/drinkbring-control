/**
 * POST /api/cloudcart/push/preview
 *
 * Read-only. Pulls the LIVE current description from CloudCart for one
 * product (NOT the Supabase cached copy — Frina may have edited in admin
 * since the last sync). Pairs it with the AI proposed text. Returns both
 * so the approval UI can render a side-by-side diff.
 *
 * NEVER does a PATCH. Safe to call any number of times.
 *
 *   curl -X POST .../api/cloudcart/push/preview \
 *        -d '{"cloudcart_id": 5103}'
 */
import { NextResponse } from "next/server";
import { getProduct } from "@/lib/cloudcart";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { sanitizeHtml } from "@/lib/sanitize";
import { getAuthUser, unauthorized } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  let body: { cloudcart_id?: number };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const ccId = Number(body.cloudcart_id);
  if (!Number.isFinite(ccId)) {
    return NextResponse.json({ error: "cloudcart_id required" }, { status: 400 });
  }

  // 1. Supabase: get our AI text + product name + push status
  const sb = await getSupabaseServerClient();
  const { data: row, error } = await sb
    .from("products")
    .select(
      "name, ai_description, ai_subheading, ai_enriched_at, cloudcart_pushed_at, url, image, price",
    )
    .eq("cloudcart_id", ccId)
    .maybeSingle();
  if (error || !row) {
    return NextResponse.json(
      { error: error?.message ?? "product not found" },
      { status: 404 },
    );
  }
  if (!row.ai_description) {
    return NextResponse.json(
      { error: "no AI description for this product yet" },
      { status: 409 },
    );
  }

  // 2. CloudCart: get the LIVE current shop description + subheading (not our
  // cached ones). Sanitised server-side before sending to the modal — these
  // strings cross the trust boundary, and the modal renders the description
  // via dangerouslySetInnerHTML.
  let liveCurrent: string | null = null;
  let liveSubheading: string | null = null;
  let liveError: string | null = null;
  try {
    const fresh = await getProduct(ccId);
    const raw =
      (fresh.data.attributes.description as string | null | undefined) ?? "";
    liveCurrent = sanitizeHtml(raw);
    const rawShort =
      (fresh.data.attributes.short_description as string | null | undefined) ?? "";
    liveSubheading = sanitizeHtml(rawShort);
  } catch (e) {
    liveError = (e as Error).message;
  }

  return NextResponse.json({
    cloudcart_id: ccId,
    name: row.name,
    url: row.url,
    ai_description: row.ai_description,
    ai_subheading: row.ai_subheading ?? null,
    ai_enriched_at: row.ai_enriched_at,
    cloudcart_pushed_at: row.cloudcart_pushed_at,
    shop_description_live: liveCurrent,
    shop_subheading_live: liveSubheading,
    shop_description_live_error: liveError,
    image_url: row.image ?? null,
    price: row.price ?? null,
  });
}
