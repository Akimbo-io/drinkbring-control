import { PageHeader } from "@/components/ui/sectiontitle";
import { Icons } from "@/components/ui/icons";
import { type PostCardData } from "@/components/social/post-card";
import { VideoComposer } from "@/components/social/video-composer";
import { SocialComposeButton } from "@/components/social/social-composer";
import { OfferComposeButton } from "@/components/social/offer-composer";
import { getSocialPostsResult, type SocialPost } from "@/lib/social";
import { isLiveMode } from "@/lib/app-settings";

const CHANNEL_LABEL: Record<SocialPost["channel"], PostCardData["channel"]> = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  viber: "Facebook", // PostCard doesn't model Viber; closest visual
};

// 1:1 — never report a failed or published post as something else.
const STATUS_LABEL: Record<SocialPost["status"], PostCardData["status"]> = {
  draft: "drafted",
  scheduled: "scheduled",
  published: "published",
  failed: "failed",
};

function toCard(p: SocialPost): PostCardData {
  const fmt = (iso: string) =>
    new Date(iso).toLocaleString("bg-BG", { dateStyle: "medium", timeStyle: "short" });
  const when =
    p.status === "published" && p.published_at
      ? fmt(p.published_at)
      : p.scheduled_at
        ? fmt(p.scheduled_at)
        : p.published_at
          ? fmt(p.published_at)
          : "Чернова";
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
  };
}

export default async function SocialPage() {
  const liveEnabled = await isLiveMode();
  const { posts: dbPosts, error: loadError } = await getSocialPostsResult(30);
  const posts: PostCardData[] = dbPosts.map(toCard);

  return (
    <div className="flex flex-col gap-5 lg:h-[calc(100dvh-8rem)] lg:overflow-hidden">
      <PageHeader
        eyebrow="Социални"
        title="Публикувай видео"
        description="Избери готов клип, добави текст и насрочи кога да излезе. За пост само с текст или снимка използвай „Текстова публикация“."
        actions={
          <div className="flex items-center gap-2">
            <OfferComposeButton live={liveEnabled} />
            <SocialComposeButton live={liveEnabled} />
          </div>
        }
      />

      {loadError ? (
        <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 p-3 text-xs text-cream-muted">
          <Icons.info className="mt-0.5 size-3.5 shrink-0 text-warning" />
          <span>
            Връзката с данните не работи. Опашката може да не е актуална.
          </span>
        </div>
      ) : null}

      <VideoComposer posts={posts} live={liveEnabled} />
    </div>
  );
}
