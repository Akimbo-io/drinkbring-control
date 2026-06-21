/**
 * POST /api/digest/generate
 *
 * Manual "Генерирай сега" trigger from /digest. Same pipeline as the cron
 * route, gated on a logged-in session instead of the cron secret. Safe to
 * re-run — today's digest row is replaced, never duplicated.
 */
import { NextResponse } from "next/server";
import { generateNewsDigest } from "@/lib/news-digest";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { canAfford, insufficientCredits, recordUsage } from "@/lib/credits";
import { costOf } from "@/lib/credits/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST() {
  if (!(await getAuthUser())) return unauthorized();

  const charge = costOf("news.digest");
  const gate = await canAfford(charge.credits);
  if (!gate.ok) return insufficientCredits(gate);

  const summary = await generateNewsDigest();
  if (summary.ok) {
    await logActivity({
      action: "digest.generate",
      entityType: "digest",
      entityLabel: "Новинарски дайджест",
      status: "generated",
    });
    // Charge only when a Claude call actually happened (fresh items scanned).
    // A day with nothing fresh short-circuits before the model and is free.
    if (summary.itemsScanned > 0) {
      await recordUsage({
        action: "news.digest",
        credits: charge.credits,
        rawUsd: charge.rawUsd,
        rawEur: charge.rawEur,
        entityType: "digest",
        entityLabel: "Новинарски дайджест",
        metadata: { scanned: summary.itemsScanned, picked: summary.itemsPicked },
      });
    }
  }
  return NextResponse.json(summary, { status: summary.ok ? 200 : 500 });
}
