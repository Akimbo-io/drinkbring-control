/**
 * Daily auto-draft picker — Agent 03's "нова статия всеки ден".
 *
 * Each day the cron picks ONE brief from SEED_CALENDAR and generates a draft
 * article that waits in „Чернови" for the operator to review → add a hero →
 * publish. Nothing reaches CloudCart automatically (publish keeps its own
 * approval gate).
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
  };
}
