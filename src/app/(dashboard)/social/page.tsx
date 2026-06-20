import { PageHeader } from "@/components/ui/sectiontitle";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Icons } from "@/components/ui/icons";
import { StatTile } from "@/components/dashboard/stat-tile";
import { PostCard, type PostCardData } from "@/components/social/post-card";
import { NewPostButton } from "@/components/social/new-post-modal";
import { VideoPostButton } from "@/components/social/video-compose-modal";
import { EmptyState } from "@/components/ui/empty";
import { getSocialPostsResult, type SocialPost } from "@/lib/social";

const CHANNEL_LABEL: Record<SocialPost["channel"], PostCardData["channel"]> = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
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
  const title = (split > 0 ? cap.slice(0, split) : cap).slice(0, 120) || "—";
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
  const liveEnabled = process.env.SOCIAL_PUBLISH_ENABLED === "true";
  const { posts: dbPosts, error: loadError } = await getSocialPostsResult(30);
  const posts: PostCardData[] = dbPosts.map(toCard);
  const ready = posts.filter((p) => p.status === "scheduled").length;
  const drafts = posts.filter((p) => p.status === "drafted").length;
  return (
    <>
      <PageHeader
        eyebrow="Социални"
        title="Съдържание и публикуване"
        description="Готови сценарии за Facebook, Instagram и TikTok с тон, който пасва на бранда."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <VideoPostButton />
            <NewPostButton />
          </div>
        }
      />

      <section className="grid grid-cols-2 gap-4">
        <StatTile
          variant="primary"
          label="Готови за публикуване"
          value={String(ready)}
          hint="насрочени за публикуване"
          icon={Icons.send}
          accent="success"
        />
        <StatTile
          label="Чернови"
          value={String(drafts)}
          hint="чакат одобрение"
          icon={Icons.pen}
          accent="brass"
        />
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Опашка за публикуване</CardTitle>
              <CardDescription>
                Преглед, редакция и одобрение преди публикуване.
              </CardDescription>
            </div>
            <Icons.send className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-3">
            {loadError ? (
              <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 p-3 text-xs text-cream-muted">
                <Icons.info className="mt-0.5 size-3.5 shrink-0 text-warning" />
                <span>
                  Връзката с данните не работи. Показаното може да не е
                  актуално.
                </span>
              </div>
            ) : posts.length === 0 ? (
              <EmptyState
                icon={Icons.sparkles}
                title="Все още няма публикации"
                description="Генерирай съдържание от Видео студио или създай ръчен пост — той ще се появи тук."
              />
            ) : (
              posts.map((post) => (
                <PostCard key={post.id} post={post} live={liveEnabled} />
              ))
            )}
          </CardContent>
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Тон на бранда</CardTitle>
                <CardDescription>Как звучи DrinkBring</CardDescription>
              </div>
              <Icons.sparkles className="text-brass size-5" />
            </CardHeader>
            <CardContent className="space-y-3">
              {/* h4 (not SectionLabel/h2): keeps heading order under the h3 CardTitle */}
              <h4 className="text-[11px] uppercase tracking-[0.16em] text-cream-faint mb-3">
                Глас
              </h4>
              <ul className="space-y-2 text-xs text-cream-muted">
                <li className="flex items-start gap-2">
                  <Icons.check className="text-success size-3.5 mt-0.5 shrink-0" />
                  Експертно, но не високомерно
                </li>
                <li className="flex items-start gap-2">
                  <Icons.check className="text-success size-3.5 mt-0.5 shrink-0" />
                  Истории за дестилации, не маркетингови клишета
                </li>
                <li className="flex items-start gap-2">
                  <Icons.check className="text-success size-3.5 mt-0.5 shrink-0" />
                  Препоръки за съчетаване, не за повод
                </li>
              </ul>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Хук тест</CardTitle>
                <CardDescription>Първите 3 секунди</CardDescription>
              </div>
              <Icons.zap className="text-brass size-5" />
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-xs text-cream-faint">
                Статистика за първите 3 секунди ще се появи след първите
                публикации с данни от Meta/TikTok.
              </p>
            </CardContent>
          </Card>
        </div>
      </section>
    </>
  );
}
