/**
 * Auto-draft picker — Agent 03. Cadence lives in pg_cron (db/043: twice a
 * week, Tue & Fri 04:00 UTC), not here — each run picks ONE brief from
 * SEED_CALENDAR and generates a draft article that waits in „Чернови" for the
 * operator to review → add a hero → publish. Nothing reaches CloudCart
 * automatically (publish keeps its own approval gate).
 *
 * Picking strategy:
 *   - First pass: the first seed brief whose keyword has no post yet, so the
 *     first ~24 days each cover a distinct topic.
 *   - After the calendar is exhausted: refresh the seed topic whose newest post
 *     is the oldest (a fresh take on the stalest subject), never a random dupe.
 *
 * Safety:
 *   - Gated by BLOG_AUTODRAFT_ENABLED (default off). Draft generation spends
 *     Claude tokens, so the daily spend is opt-in — the operator flips the env
 *     var when they want a fresh draft every morning. `force` bypasses the gate
 *     for manual "generate today's draft now" / testing.
 *   - Idempotent: at most one auto-draft per Sofia-day (marked in brief.autoDate),
 *     so a double cron fire or a manual run + cron on the same day won't
 *     double-spend.
 */
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { SEED_CALENDAR, type BlogBrief } from "@/lib/blog-standard";
import { generateBlogPost } from "@/lib/blog-generate";
import { generatePostImages } from "@/lib/blog-image";
import type { Charge } from "@/lib/credits/pricing";

export type AutoDraftSummary = {
  ok: boolean;
  enabled: boolean;
  skipped?: string;
  brief?: { topic: string; keyword: string };
  id?: number | null;
  slug?: string;
  title?: string;
  wordCount?: number;
  productsUsed?: number;
  warnings?: string[];
  error?: string;
  /** Cover + in-article hero step, run right after the draft is written so an
   *  auto-draft is never born coverless. Fail-soft: a failure here still ships the
   *  draft (text-only). `charge` is the real image spend the cron route meters as
   *  system spend. */
  image?: { ok: boolean; imagesOk?: number; charge?: Charge; error?: string };
  /** Self-heal: a prior run killed at the 300s cap can leave an AI draft
   *  coverless. When one exists, this run repairs it INSTEAD of drafting a new
   *  article (one image job per invocation is what fits the cap). */
  healed?: { id: number; title: string | null; ok: boolean; imagesOk?: number; charge?: Charge; error?: string };
};

function sofiaDate(): string {
  // sv-SE locale yields YYYY-MM-DD; pin to Sofia so the "one per day" window
  // matches the operator's calendar, not UTC.
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Sofia" });
}

type ExistingRow = {
  id: number;
  keyword: string | null;
  created_at: string;
  brief: { autoDate?: string } | null;
};

/** A single brief from the 12-week seed plan. */
export type SeedBrief = (typeof SEED_CALENDAR)[number];

/**
 * Pick the next seed brief to write: the first plan keyword with no post yet
 * (so the opening ~24 articles each cover a distinct topic), and once the plan
 * is exhausted, a fresh take on the seed topic whose newest post is the oldest.
 *
 * Pure — the caller supplies existing posts NEWEST-FIRST (so the first row per
 * keyword is that keyword's latest). Returns null only if the plan is empty.
 * Shared by the daily auto-draft cron and the on-demand „Нова статия" button.
 */
export function pickSeedBrief(
  rows: Array<{ keyword: string | null; created_at: string }>,
): SeedBrief | null {
  const usedKeywords = new Set(
    rows.map((r) => (r.keyword ?? "").toLowerCase()).filter(Boolean),
  );
  const fresh = SEED_CALENDAR.find(
    (b) => !usedKeywords.has(b.keyword.toLowerCase()),
  );
  if (fresh) return fresh;

  // Calendar exhausted — refresh the seed topic whose newest post is oldest.
  const latestByKeyword = new Map<string, string>();
  for (const r of rows) {
    const k = (r.keyword ?? "").toLowerCase();
    if (k && !latestByKeyword.has(k)) latestByKeyword.set(k, r.created_at);
  }
  return (
    [...SEED_CALENDAR].sort((a, b) => {
      const la = latestByKeyword.get(a.keyword.toLowerCase()) ?? "";
      const lb = latestByKeyword.get(b.keyword.toLowerCase()) ?? "";
      return la.localeCompare(lb); // oldest-newest-post first
    })[0] ?? null
  );
}

/** The shape returned when a coverless draft is (or fails to be) repaired. */
export type CoverHealResult = NonNullable<AutoDraftSummary["healed"]>;

/**
 * Repair the OLDEST auto-draft with no cover image, if any. Generates its hero +
 * cover with a fresh serverless budget for JUST the two images — the drafting
 * run does article + images serially and can blow the 300s cap mid-cover (that
 * is exactly how a draft is born coverless); this dedicated pass never races the
 * article, so it has the whole budget. Returns null when nothing needs healing.
 *
 * Shared by the twice-weekly drafting cron (self-correcting) AND the frequent
 * blog-cover-heal cron (fast recovery). Callers meter `charge` as system spend.
 */
export async function healOldestCoverlessDraft(): Promise<CoverHealResult | null> {
  const sb = getSupabaseAdminClient();
  if (!sb) return null;
  const { data: baldRow } = await sb
    .from("blog_posts")
    .select("id, title")
    .eq("status", "draft")
    .eq("source", "ai")
    .is("cover_image_url", null)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  const bald = baldRow as { id: number; title: string | null } | null;
  if (!bald) return null;
  try {
    const img = await generatePostImages(bald.id);
    return img.ok
      ? { id: bald.id, title: bald.title, ok: true, imagesOk: img.meta.imagesOk, charge: img.charge }
      : { id: bald.id, title: bald.title, ok: false, error: img.error };
  } catch (e) {
    return { id: bald.id, title: bald.title, ok: false, error: (e as Error).message };
  }
}

export async function generateDailyDraft(
  opts: { force?: boolean } = {},
): Promise<AutoDraftSummary> {
  const enabled = process.env.BLOG_AUTODRAFT_ENABLED === "true";
  if (!enabled && !opts.force) {
    return { ok: true, enabled, skipped: "disabled" };
  }

  const sb = getSupabaseAdminClient();
  if (!sb) {
    return { ok: false, enabled, error: "needs SUPABASE_SERVICE_ROLE_KEY configured" };
  }

  const today = sofiaDate();

  // Self-heal BEFORE anything else: a run killed at Vercel's 300s cap can leave
  // an AI draft with no cover. Repair the oldest one and STOP (the dedicated
  // blog-cover-heal cron does this every few minutes too; this keeps the
  // twice-weekly run self-correcting even if that cron is ever disabled).
  const healed = await healOldestCoverlessDraft();
  if (healed) {
    return {
      ok: healed.ok,
      enabled,
      skipped: "излекувана чернова без корица — нова статия при следващия пуск",
      healed,
    };
  }

  // Recent posts: enough history to know which seed topics are covered and to
  // detect today's auto-draft. 500 rows >> the 24-entry calendar.
  const { data, error } = await sb
    .from("blog_posts")
    .select("id, keyword, created_at, brief")
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) {
    return { ok: false, enabled, error: `couldn't read blog_posts: ${error.message}` };
  }
  const rows = (data ?? []) as ExistingRow[];

  // Idempotency: one auto-draft per Sofia-day.
  if (!opts.force && rows.some((r) => r.brief?.autoDate === today)) {
    return { ok: true, enabled, skipped: "вече има авто-чернова за днес" };
  }

  // Pick the brief (shared with the on-demand „Нова статия" button).
  const pick = pickSeedBrief(rows);
  if (!pick) {
    return { ok: false, enabled, error: "SEED_CALENDAR е празен" };
  }

  const brief: BlogBrief = {
    topic: pick.topic,
    keyword: pick.keyword,
    type: pick.type,
    typesFilter: pick.types,
    cluster: pick.cluster,
    author: "DrinkBring",
    auto: true,
    autoDate: today,
  };

  const result = await generateBlogPost(brief);

  // Cover + in-article hero, the same step the one-click „Нова статия" button
  // runs — so the daily draft is complete, not a placeholder-coverless stub.
  // Fail-soft: the draft row is already saved, so any image error (or a near-cap
  // timeout on Hobby) degrades to a text-only draft the operator can illustrate
  // from the card. Spend is metered as SYSTEM spend by the cron route, not blocked.
  let image: AutoDraftSummary["image"];
  if (result.ok && result.id != null) {
    try {
      const img = await generatePostImages(result.id);
      image = img.ok
        ? { ok: true, imagesOk: img.meta.imagesOk, charge: img.charge }
        : { ok: false, error: img.error };
    } catch (e) {
      image = { ok: false, error: (e as Error).message };
    }
  }

  return {
    ok: result.ok,
    enabled,
    brief: { topic: pick.topic, keyword: pick.keyword },
    id: result.id,
    slug: result.slug,
    title: result.title,
    wordCount: result.wordCount,
    productsUsed: result.productsUsed,
    warnings: result.warnings,
    error: result.error,
    image,
  };
}
