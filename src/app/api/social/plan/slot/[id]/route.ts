/**
 * PATCH /api/social/plan/slot/[id]  { caption?: string, product_name?: string, product_id?: number | null }
 *
 * Edit a planned slot's text before drafting it. Needed for the two-bottle
 * deals (the agent leaves them empty: bottles and price come from the team)
 * and handy for any tweak Frina wants before a slot becomes a draft. Slots
 * that already have a draft are edited in the queue, not here.
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Body = { caption?: unknown; product_name?: unknown; product_id?: unknown };

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getAuthUser())) return unauthorized();
  const { id } = await ctx.params;
  const slotId = Number(id);
  if (!Number.isFinite(slotId)) return NextResponse.json({ error: "невалидно id" }, { status: 400 });

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const update: Record<string, unknown> = {};
  if (body.caption !== undefined) {
    if (typeof body.caption !== "string" || body.caption.length > 4000) {
      return NextResponse.json({ error: "текстът е невалиден или прекалено дълъг (до 4000 знака)" }, { status: 422 });
    }
    update.caption = body.caption.trim() || null;
  }
  if (body.product_name !== undefined) {
    if (typeof body.product_name !== "string" || body.product_name.length > 300) {
      return NextResponse.json({ error: "името на продукта е невалидно" }, { status: 422 });
    }
    update.product_name = body.product_name.trim() || null;
  }
  if (body.product_id !== undefined) {
    if (body.product_id !== null && !Number.isFinite(Number(body.product_id))) {
      return NextResponse.json({ error: "product_id е невалидно" }, { status: 422 });
    }
    update.product_id = body.product_id === null ? null : Number(body.product_id);
  }
  if (Object.keys(update).length === 0) return NextResponse.json({ error: "Няма какво да се запази." }, { status: 400 });

  const sb = getSupabaseAdminClient();
  if (!sb) return NextResponse.json({ error: "needs SUPABASE_SERVICE_ROLE_KEY configured" }, { status: 503 });
  const { data, error } = await sb
    .from("content_plan_slots")
    .update(update as never)
    .eq("id", slotId)
    .eq("status", "planned")
    .select("id, product_id, product_name, caption, status")
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "слотът не е намерен или вече има чернова" }, { status: 409 });
  return NextResponse.json({ ok: true, slot: data });
}
