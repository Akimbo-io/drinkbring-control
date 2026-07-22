import { PageHeader } from "@/components/ui/sectiontitle";
import { Icons } from "@/components/ui/icons";
import { SocialQueue, type QueuePost } from "@/components/social/queue";
import { Composer } from "@/components/social/composer";
import { SocialComposeButton } from "@/components/social/social-composer";
import { getSocialPostsResult, type SocialPost } from "@/lib/social";
import { isLiveMode } from "@/lib/app-settings";

const CHANNEL_LABEL: Record<SocialPost["channel"], QueuePost["channel"]> = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  viber: "Facebook", // the queue doesn't model Viber; closest visual
};

// 1:1 — never report a failed or published post as something else.
const STATUS_LABEL: Record<SocialPost["status"], QueuePost["status"]> = {
  draft: "drafted",
  scheduled: "scheduled",
  published: "published",
  failed: "failed",
};

/**
 * Where a row came from, read off the columns each creator sets:
 *   Студио „Публикация" (/api/social/generate-post) writes product_id and no
 *   studio_job; everything built in Социални writes studio_job (a clip) or
 *   neither (a still / text post), never product_id.
 * This is what lets the queue explain the drafts nobody remembers making.
 */
function originOf(p: SocialPost): QueuePost["origin"] {
  return p.product_id != null && !p.studio_job ? "studio" : "manual";
}

function toQueuePost(p: SocialPost): QueuePost {
  const fmt = (iso: string) =>
    new Date(iso).toLocaleString("bg-BG", { dateStyle: "medium", timeStyle: "short" });
  // A bare date is ambiguous in a list that mixes „when it went out" with „when
  // it is due" and „when it was made", so the verb travels with the timestamp.
  const when =
    p.status === "published" && p.published_at
      ? `публикувана ${fmt(p.published_at)}`
      : p.scheduled_at
        ? `излиза ${fmt(p.scheduled_at)}`
        : p.published_at
          ? `публикувана ${fmt(p.published_at)}`
          : `създадена ${fmt(p.created_at)}`;
  const cap = (p.caption ?? "").trim();
  const split = cap.indexOf("\n");
  const title = (split > 0 ? cap.slice(0, split) : cap).slice(0, 120) || "·";
  const body = split > 0 ? cap.slice(split + 1).trim() : "";
  return {
    id: String(p.id),
    when,
    channel: CHANNEL_LABEL[p.channel],
    status: STATUS_LABEL[p.status],
    title,
    body,
    fullText: cap,
    creativeUrl: p.asset_url ?? undefined,
    origin: originOf(p),
  };
}

export default async function SocialPage() {
  const liveEnabled = await isLiveMode();
  const { posts: dbPosts, error: loadError } = await getSocialPostsResult(30);
  const posts: QueuePost[] = dbPosts.map(toQueuePost);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Социални"
        title="Публикувай и насрочи"
        description="Избери видео или снимка, добави текст и насрочи кога да излезе. Готовите публикации чакат одобрението ти долу."
        actions={
          <div className="flex items-center gap-2">
            <SocialComposeButton live={liveEnabled} />
          </div>
        }
      />

      {loadError ? (
        <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 p-3 text-xs text-cream-muted">
          <Icons.info className="mt-0.5 size-3.5 shrink-0 text-warning" />
          <span>Връзката с данните не работи. Списъкът с публикации може да не е актуален.</span>
        </div>
      ) : null}

      <Composer live={liveEnabled} />

      <SocialQueue posts={posts} live={liveEnabled} />
    </div>
  );
}
