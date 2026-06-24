/**
 * Autonomous blog engine — the "Автономен режим" loop.
 *
 * When the blog_autonomous flag is ON (app_settings, flipped from the /blog
 * toggle), a daily cron calls runAutonomousBlog(). It reads the live publishing
 * CADENCE (the same calendar the /blog rail shows) and, if the blog is due for a
 * post, publishes ONE clean draft — generating a complete one first if the queue
 * has none. Fully hands-off: follow the calendar → ensure a draft → publish.
 *
 * SAFETY — three independent gates, none of which this code can flip on its own:
 *   1. blog_autonomous must be enabled (owner-only UI toggle).
 *   2. publishBlogPost respects BLOG_PUBLISH_ENABLED: while that env is off the
 *      whole loop is a SIMULATION — it decides + picks a draft and reports what
 *      it WOULD publish, but writes nothing to the live shop.
 *   3. Only CLEAN drafts auto-publish: a body, a cover image, no open warnings,
 *      no unfilled [ДАННИ:] placeholder. Anything else is left for a human.
 *
 * Cadence-driven volume: it never exceeds the per-phase ceiling, spaces posts at
 * least `minSpacingDays` apart, and only pushes when behind/late — so it tends
 * toward the target rhythm (2/wk ramp → 3/wk growth) instead of dumping posts.
 */
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getPublishedTimeline } from "@/lib/blog";
import { computeCadence, type Cadence } from "@/lib/blog-cadence";
import { generateDailyDraft } from "@/lib/blog-autodraft";
import { generatePostImages } from "@/lib/blog-image";
import { publishBlogPost } from "@/lib/blog-publish";
import { isAutonomousBlogEnabled } from "@/lib/app-settings";
import type { Charge } from "@/lib/credits/pricing";

export const AUTONOMOUS_CONFIG = {
  /** Min whole days between autonomous publishes — a steady rhythm beats bursts
   *  (and guards against a double cron fire publishing twice). */
  minSpacingDays: 2,
  /** If this many unpublished drafts are already waiting and none is clean
   *  enough to ship, HOLD instead of generating more — they need a human, and
   *  this caps unattended Claude/image spend. */
  pileupHold: 3,
} as const;

export type AutonomousDecision = { publish: boolean; reason: string };

/**
 * Should the loop publish a post right now? Pure — drives off the cadence state
 * machine (which already encodes the SEO rules) plus a spacing guard. Exported
 * for unit testing.
 */
export function decideAutonomousPublish(c: Cadence): AutonomousDecision {
  // Spacing guard first: never publish twice within minSpacingDays, even when
  // "behind" — keeps a human-looking rhythm and absorbs a double cron fire.
  if (c.daysSinceLast != null && c.daysSinceLast < AUTONOMOUS_CONFIG.minSpacingDays) {
    return {
      publish: false,
      reason: `последна публикация преди ${c.daysSinceLast} д — изчаквам ритъма (мин. ${AUTONOMOUS_CONFIG.minSpacingDays} д)`,
    };
  }
  switch (c.state) {
    case "not_started":
      return { publish: true, reason: "още няма публикувани статии — пускам първата" };
    case "late":
      return {
        publish: true,
        reason: `${c.daysSinceLast} дни без нова статия — наваксвам по график`,
      };
    case "behind":
      return {
        publish: true,
        reason: `${c.last7}/${c.targetPerWeek} статии за 7 дни — публикувам по график`,
      };
    case "over":
      return {
        publish: false,
        reason: `${c.last7} за 7 дни при таван ${c.ceilingPerWeek} — пауза за качество`,
      };
    case "on_track":
    default:
      return {
        publish: false,
        reason: `${c.last7}/${c.targetPerWeek} за 7 дни — в график, изчаквам`,
      };
  }
}

type DraftRow = {
  id: number;
  title: string;
  body_html: string | null;
  cover_image_url: string | null;
  warnings: string[] | null;
};

/** A draft is safe to auto-publish only when fully complete. */
function isPublishable(r: DraftRow): boolean {
  const body = r.body_html ?? "";
  if (!body.trim()) return false;
  if (body.includes("[ДАННИ:")) return false; // unfilled data placeholder
  if (!r.cover_image_url) return false; // no cover
  if ((r.warnings?.length ?? 0) > 0) return false; // open warnings
  return true;
}

type Sb = NonNullable<ReturnType<typeof getSupabaseAdminClient>>;

/** Unpublished drafts, oldest first (FIFO — ship the longest-waiting one). */
async function fetchUnpublishedDrafts(sb: Sb): Promise<DraftRow[]> {
  const { data, error } = await sb
    .from("blog_posts")
    .select("id, title, body_html, cover_image_url, warnings")
    .is("cloudcart_post_id", null)
    .in("status", ["draft", "in_review"])
    .order("created_at", { ascending: true })
    .limit(25);
  if (error || !data) return [];
  return data as DraftRow[];
}

export type AutonomousSummary = {
  ok: boolean;
  enabled: boolean;
  /** Set when the loop didn't run the full path (disabled / held / config). */
  skipped?: string;
  cadence?: {
    state: Cadence["state"];
    last7: number;
    targetPerWeek: number;
    ceilingPerWeek: number;
    daysSinceLast: number | null;
  };
  decision?: AutonomousDecision;
  /** What the loop actually did this run. */
  action?: "held" | "published" | "simulated" | "generated_only" | "none";
  /** True while BLOG_PUBLISH_ENABLED is off — nothing went live. */
  dryRun?: boolean;
  reason?: string;
  postId?: number | null;
  title?: string;
  /** Present when the loop had to generate a draft this run. Carries the word
   *  count + image step so the cron route can meter generate + image spend. */
  generated?: {
    id: number | null;
    title?: string;
    ok: boolean;
    error?: string;
    wordCount?: number;
    image?: { ok: boolean; imagesOk?: number; charge?: Charge; error?: string };
  };
  error?: string;
};

export async function runAutonomousBlog(
  opts: { force?: boolean } = {},
): Promise<AutonomousSummary> {
  const enabled = opts.force || (await isAutonomousBlogEnabled());
  if (!enabled) return { ok: true, enabled: false, skipped: "disabled" };

  const sb = getSupabaseAdminClient();
  if (!sb) {
    return { ok: false, enabled: true, error: "needs SUPABASE_SERVICE_ROLE_KEY configured" };
  }

  // Cadence from the real published timeline (the /blog calendar).
  const timeline = await getPublishedTimeline();
  const cadence = computeCadence(timeline, new Date());
  const cadenceLite = {
    state: cadence.state,
    last7: cadence.last7,
    targetPerWeek: cadence.targetPerWeek,
    ceilingPerWeek: cadence.ceilingPerWeek,
    daysSinceLast: cadence.daysSinceLast,
  };

  const decision = decideAutonomousPublish(cadence);
  if (!decision.publish) {
    return { ok: true, enabled: true, cadence: cadenceLite, decision, action: "held", reason: decision.reason };
  }

  // Due for a post — find a clean draft to ship.
  const drafts = await fetchUnpublishedDrafts(sb);
  let target = drafts.find(isPublishable) ?? null;
  let generated: AutonomousSummary["generated"];

  if (!target) {
    // None ready. If drafts are piling up unclean, a human is needed — hold
    // rather than spend on yet another draft.
    if (drafts.length >= AUTONOMOUS_CONFIG.pileupHold) {
      return {
        ok: true,
        enabled: true,
        cadence: cadenceLite,
        decision,
        action: "held",
        reason: `${drafts.length} чернови чакат преглед — не генерирам нови`,
      };
    }
    // Generate a draft (text), then add its cover + hero so it's publishable.
    const gen = await generateDailyDraft({ force: true });
    if (!gen.ok || gen.id == null) {
      return {
        ok: false,
        enabled: true,
        cadence: cadenceLite,
        decision,
        action: "generated_only",
        generated: { id: gen.id ?? null, title: gen.title, ok: gen.ok, error: gen.error, wordCount: gen.wordCount },
        error: gen.error ?? "генерирането на чернова не успя",
      };
    }

    // Cover + in-article hero (same pipeline as the „Добави снимки" button).
    // Fail-soft: a draft with no cover simply isn't auto-published this run —
    // it waits for a human rather than going live coverless.
    let image: NonNullable<AutonomousSummary["generated"]>["image"];
    try {
      const img = await generatePostImages(gen.id);
      image = img.ok
        ? { ok: true, imagesOk: img.meta.imagesOk, charge: img.charge }
        : { ok: false, error: img.error };
    } catch (e) {
      image = { ok: false, error: (e as Error).message };
    }
    generated = {
      id: gen.id,
      title: gen.title,
      ok: gen.ok,
      error: gen.error,
      wordCount: gen.wordCount,
      image,
    };

    const fresh = await fetchUnpublishedDrafts(sb);
    target = fresh.find((d) => d.id === gen.id && isPublishable(d)) ?? null;
    if (!target) {
      // Generated but not clean enough (image step failed / open warnings) —
      // leave it in „Чернови" for a human; don't auto-publish a stub.
      return {
        ok: true,
        enabled: true,
        cadence: cadenceLite,
        decision,
        action: "generated_only",
        generated,
        reason: image.ok
          ? "новата чернова се нуждае от преглед преди публикуване"
          : `черновата е готова, но изображенията не успяха: ${image.error ?? "грешка"}`,
      };
    }
  }

  // Publish it. Autonomous → land it live (activate). Respects the env master
  // switch: dry-run (simulation) while BLOG_PUBLISH_ENABLED is off.
  const pub = await publishBlogPost(target.id, { autonomous: true, activate: true });
  if (!pub.ok) {
    return {
      ok: false,
      enabled: true,
      cadence: cadenceLite,
      decision,
      action: "none",
      postId: target.id,
      title: target.title,
      generated,
      error: pub.error,
    };
  }

  return {
    ok: true,
    enabled: true,
    cadence: cadenceLite,
    decision,
    action: pub.dry_run ? "simulated" : "published",
    dryRun: pub.dry_run,
    reason: pub.dry_run ? pub.reason : decision.reason,
    postId: target.id,
    title: target.title,
    generated,
  };
}
