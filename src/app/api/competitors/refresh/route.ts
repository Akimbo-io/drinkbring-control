/**
 * POST /api/competitors/refresh
 *
 * On-demand competitor price refresh — the real work behind the "Обнови"
 * button on /competitors. Re-scrapes the working shops and re-matches against
 * our catalog (the scrape + match stages of the daily cron), then the client
 * re-pulls the page so the table, KPIs and the per-shop "scraped" dots update.
 *
 * Auth: a logged-in dashboard user (getAuthUser). This is operator-triggered,
 * not machine-triggered, so it does NOT use the cron secret.
 *
 * Cooldown: scraping hits five live competitor sites, so we refuse if a scan
 * already landed within COOLDOWN_MIN minutes (read from competitor_prices.
 * observed_at, which the record RPC bumps on every write). This stops rapid
 * re-clicks from hammering the competitors. The client also disables the
 * button while a request is in flight; a concurrent run from a second tab is
 * the only gap, and it's harmless — writes are idempotent on
 * (product, shop, date).
 */
import { NextResponse } from "next/server";
import { runCompetitorRefresh } from "@/lib/cron-orchestrator";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300; // Vercel Hobby cap. Scrape+match fit inside it.

const COOLDOWN_MIN = 10;

export async function POST() {
  if (!(await getAuthUser())) return unauthorized();

  const sb = await getSupabaseServerClient();

  // Cooldown guard — how long since the freshest price observation?
  const { data: latest } = await sb
    .from("competitor_prices")
    .select("observed_at")
    .order("observed_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (latest?.observed_at) {
    const ageMs = Date.now() - new Date(latest.observed_at).getTime();
    const cooldownMs = COOLDOWN_MIN * 60_000;
    if (ageMs < cooldownMs) {
      const mins = Math.max(1, Math.round(ageMs / 60_000));
      return NextResponse.json(
        {
          error: "cooldown",
          message: `Цените са обновени преди ${mins} мин. Изчакай малко преди ново сканиране.`,
          observed_at: latest.observed_at,
          retry_after_min: Math.ceil((cooldownMs - ageMs) / 60_000),
        },
        { status: 429 },
      );
    }
  }

  const summary = await runCompetitorRefresh();

  const scrape = summary.stages.find((s) => s.stage === "scrape");
  const match = summary.stages.find((s) => s.stage === "match");
  const scrapeTotals = (scrape?.details as { totals?: { scraped?: number } })?.totals;
  const matchDetails = match?.details as { written?: number } | undefined;

  await logActivity({
    action: "competitor.refresh",
    entityType: "competitors",
    summary: "Ръчно обновяване на конкурентни цени",
    after: `${matchDetails?.written ?? 0} цени от ${scrapeTotals?.scraped ?? 0} оферти`,
    status: summary.ok ? "done" : "failed",
    metadata: {
      scraped: scrapeTotals?.scraped ?? 0,
      prices_written: matchDetails?.written ?? 0,
      duration_ms: summary.durationMs,
    },
  });

  return NextResponse.json(
    {
      ok: summary.ok,
      durationMs: summary.durationMs,
      scraped: scrapeTotals?.scraped ?? 0,
      pricesWritten: matchDetails?.written ?? 0,
      stages: summary.stages,
    },
    { status: 200 },
  );
}
