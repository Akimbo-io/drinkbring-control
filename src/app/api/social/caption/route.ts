/**
 * POST /api/social/caption — write a platform-aware caption for a product video.
 *
 * Body: { channel, product: { name, category?, brand_name?, price?, currency?,
 * description? } } → { ok, caption }. Pure text generation; nothing is stored
 * and nothing goes out to Buffer. The composer drops the result into the
 * caption textarea, where the operator can edit before saving the draft.
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import {
  generateSocialCaption,
  CAPTION_CHANNELS,
  type SocialChannel,
} from "@/lib/social-caption";
import { canAfford, insufficientCredits, recordUsage } from "@/lib/credits";
import { costOf } from "@/lib/credits/pricing";
import { startJob, finishJob, failJob } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const channel = body.channel as SocialChannel;
  if (!CAPTION_CHANNELS.includes(channel)) {
    return NextResponse.json({ error: "unsupported channel" }, { status: 400 });
  }

  const product = (body.product ?? {}) as Record<string, unknown>;
  const name = typeof product.name === "string" ? product.name.trim() : "";
  if (!name) {
    return NextResponse.json({ error: "product name required" }, { status: 400 });
  }

  const num = (v: unknown): number | null =>
    typeof v === "number" && Number.isFinite(v) ? v : null;
  const str = (v: unknown, max = 200): string | null =>
    typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;

  const charge = costOf("social.caption");
  const gate = await canAfford(charge.credits);
  if (!gate.ok) return insufficientCredits(gate);

  const jobId = typeof body.job_id === "string" ? body.job_id.trim() : "";
  if (jobId) {
    await startJob({
      id: jobId,
      kind: "social.caption",
      label: `Пиша текст · ${channel} · ${name}`,
      entityType: "social_post",
    });
  }

  try {
    const caption = await generateSocialCaption({
      channel,
      product: {
        name: name.slice(0, 200),
        category: str(product.category),
        brand_name: str(product.brand_name),
        price: num(product.price),
        currency: str(product.currency, 8),
        description: str(product.description, 1200),
      },
    });
    await recordUsage({
      action: "social.caption",
      credits: charge.credits,
      rawUsd: charge.rawUsd,
      rawEur: charge.rawEur,
      entityType: "social_post",
      entityLabel: "AI текст за пост",
      metadata: { channel },
    });
    if (jobId) await finishJob({ id: jobId, status: "ready", result: { caption } });
    return NextResponse.json({ ok: true, caption });
  } catch (e) {
    if (jobId) await failJob(jobId, (e as Error).message);
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
