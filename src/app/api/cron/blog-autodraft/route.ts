/**
 * POST /api/cron/blog-autodraft
 *
 * Agent 03's daily auto-draft. Caller: Supabase pg_cron via pg_net.http_post at
 * 04:00 UTC (07:00 Sofia) — after the 03:00 sync, before the 05:00 digest, so a
 * fresh draft is waiting in „Чернови" each morning. Generates ONE draft (article
 * text + cover/hero images, same as the „Нова статия" button) from SEED_CALENDAR;
 * nothing is published (the publish route keeps its own gate).
 *
 * Auth: X-Cron-Secret header matched constant-time against env.CRON_SECRET.
 * Enable: set BLOG_AUTODRAFT_ENABLED=true (default off so daily Claude spend is
 * opt-in). A body of {"force": true} bypasses both the enable flag and the
 * once-per-day guard — for manual "generate today's draft now".
 *
 *   curl -X POST https://drinkbring-dashboard.vercel.app/api/cron/blog-autodraft \
 *        -H "X-Cron-Secret: <secret>" -d '{}'
 *
 * Writes one row to cron_runs (summary.stage = "blog_autodraft").
 */
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { generateDailyDraft } from "@/lib/blog-autodraft";
import { getSupabaseSystemClient } from "@/lib/supabase/system";
import { recordUsage } from "@/lib/credits";
import { costOf } from "@/lib/credits/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300; // Vercel Hobby cap. Article ~2min + cover/hero
// ~1–2min run serially; the image step is fail-soft (see blog-autodraft), so a
// near-cap timeout still ships the already-saved draft, just text-only.

function safeSecretEq(a: string | null, b: string | undefined): boolean {
  if (!a || !b) return false;
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export async function POST(req: Request) {
  const expected = process.env.CRON_SECRET;
  const got = req.headers.get("x-cron-secret");
  if (!expected) {
    return NextResponse.json(
      { error: "CRON_SECRET not configured on server" },
      { status: 500 },
    );
  }
  if (!safeSecretEq(got, expected)) {
    return NextResponse.json({ error: "bad secret" }, { status: 401 });
  }

  let force = false;
  try {
    const body = (await req.json()) as { force?: boolean };
    force = body?.force === true;
  } catch {
    // empty/invalid body → force stays false (the normal cron call sends {})
  }

  const startedAt = new Date().toISOString();
  const summary = await generateDailyDraft({ force });
  const finishedAt = new Date().toISOString();
  const durationMs = Date.now() - new Date(startedAt).getTime();

  // Charge only when a draft was truly generated. A skipped run (feature off, or
  // today's draft already exists) makes no Claude call and is free. System spend:
  // metered with the service-role client, never blocked.
  if (summary.ok && !summary.skipped) {
    const charge = costOf("blog.generate");
    await recordUsage(
      {
        action: "blog.generate",
        credits: charge.credits,
        rawUsd: charge.rawUsd,
        rawEur: charge.rawEur,
        entityType: "blog_post",
        entityId: summary.id ?? null,
        entityLabel: summary.title ?? "Авто-чернова",
        metadata: { auto: true, words: summary.wordCount },
      },
      { system: true },
    );
  }

  // A self-healed coverless draft (prior run died at the 300s cap mid-cover)
  // rendered real images too — meter them the same way.
  if (summary.healed?.ok && summary.healed.charge) {
    const c = summary.healed.charge;
    await recordUsage(
      {
        action: "blog.image",
        credits: c.credits,
        rawUsd: c.rawUsd,
        rawEur: c.rawEur,
        entityType: "blog_post",
        entityId: summary.healed.id,
        entityLabel: summary.healed.title ?? "Авто-чернова",
        metadata: { auto: true, heal: true, images: summary.healed.imagesOk },
      },
      { system: true },
    );
  }

  // The cover/hero step now runs inline in the draft generator. Charge the real
  // image cost (computed from how many images actually rendered) as system spend.
  // A skipped or failed image step simply carries no charge — never blocked.
  if (summary.image?.ok && summary.image.charge) {
    const c = summary.image.charge;
    await recordUsage(
      {
        action: "blog.image",
        credits: c.credits,
        rawUsd: c.rawUsd,
        rawEur: c.rawEur,
        entityType: "blog_post",
        entityId: summary.id ?? null,
        entityLabel: summary.title ?? "Авто-чернова",
        metadata: { auto: true, images: summary.image.imagesOk },
      },
      { system: true },
    );
  }

  try {
    const sb = await getSupabaseSystemClient();
    const { error } = await sb.rpc("cron_run_log", {
      p_started_at: startedAt,
      p_finished_at: finishedAt,
      p_duration_ms: durationMs,
      p_ok: summary.ok,
      p_summary: { stage: "blog_autodraft", ...summary } as unknown as Record<
        string,
        unknown
      >,
    });
    if (error) console.error("cron_run_log (blog) failed:", error.message);
  } catch (e) {
    console.error("cron_run_log (blog) threw:", (e as Error).message);
  }

  return NextResponse.json(summary, { status: 200 });
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    note: "POST with X-Cron-Secret header. GET is for liveness checks only.",
  });
}
