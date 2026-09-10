/**
 * POST /api/social/plan/draft  { slot_id: number, channels?: string[] }
 *
 * Turns one plan slot into social_posts DRAFTS (one per channel) with the
 * plan's caption, the product link and the recommended time, and marks the
 * slot "drafted". The drafts then go through the normal queue: image from
 * the composer, approval, hand-off to Buffer. Nothing is published here.
 */
import { NextRequest, NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHANNELS = new Set(["facebook", "instagram", "tiktok"]);

export async function POST(req: NextRequest) {
  if (!(await getAuthUser())) return unauthorized();
  let body: { slot_id?: unknown; channels?: unknown } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const slotId = Number(body.slot_id);
  if (!Number.isFinite(slotId)) return NextResponse.json({ error: "slot_id required" }, { status: 400 });

  const sb = getSupabaseAdminClient();
  if (!sb) return NextResponse.json({ error: "needs SUPABASE_SERVICE_ROLE_KEY configured" }, { status: 503 });

  const { data: slot, error } = await sb
    .from("content_plan_slots")
    .select("id, slot_at, channels, kind, product_id, product_name, caption, status, post_id")
    .eq("id", slotId)
    .maybeSingle();
  if (error || !slot) return NextResponse.json({ error: error?.message ?? "slot not found" }, { status: 404 });
  const s = slot as { id: number; slot_at: string; channels: string[]; kind: string; product_id: number | null; product_name: string | null; caption: string | null; status: string; post_id: number | null };
  if (s.status === "drafted") return NextResponse.json({ error: "вече има чернова за този слот", post_id: s.post_id }, { status: 409 });
  if (!s.caption?.trim()) return NextResponse.json({ error: "слотът няма текст" }, { status: 422 });

  const requested = Array.isArray(body.channels) ? (body.channels as unknown[]).map(String) : s.channels;
  const channels = requested.filter((c) => CHANNELS.has(c));
  if (channels.length === 0) return NextResponse.json({ error: "няма валиден канал" }, { status: 422 });

  // A slot dated in the past (plan built late in the month) becomes an
  // unscheduled draft: the operator picks the time in the queue.
  const scheduledAt = Date.parse(s.slot_at) > Date.now() ? s.slot_at : null;
  const rows = channels.map((channel) => ({
    channel,
    caption: s.caption,
    product_id: s.product_id,
    status: "draft",
    scheduled_at: scheduledAt,
  }));
  const { data: inserted, error: insErr } = await sb.from("social_posts").insert(rows as never).select("id");
  if (insErr) return NextResponse.json({ error: insErr.message }, { status: 500 });
  const ids = ((inserted ?? []) as Array<{ id: number }>).map((r) => r.id);

  await sb.from("content_plan_slots").update({ status: "drafted", post_id: ids[0] ?? null } as never).eq("id", slotId);
  await logActivity({
    action: "social.plan.draft",
    entityType: "social_post",
    entityId: ids[0] ?? null,
    entityLabel: s.product_name ?? undefined,
    summary: `Чернова от плана: ${s.product_name ?? "публикация"} (${channels.join(", ")})`,
    status: "created",
    metadata: { slot_id: slotId, post_ids: ids },
  });
  return NextResponse.json({ ok: true, post_ids: ids, channels }, { status: 201 });
}
