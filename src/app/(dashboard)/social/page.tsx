import { PageHeader, SectionLabel } from "@/components/ui/sectiontitle";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { StatTile } from "@/components/dashboard/stat-tile";
import { PostCard, type PostCardData } from "@/components/social/post-card";
import { EmptyState } from "@/components/ui/empty";
import { getSocialPosts, type SocialPost } from "@/lib/social";

const CHANNEL_LABEL: Record<SocialPost["channel"], PostCardData["channel"]> = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "Facebook", // PostCard doesn't model YouTube yet; closest visual
  viber: "Facebook",
};

const STATUS_LABEL: Record<SocialPost["status"], PostCardData["status"]> = {
  draft: "drafted",
  scheduled: "scheduled",
  published: "approved",
  failed: "drafted",
};

function toCard(p: SocialPost): PostCardData {
  const when =
    p.scheduled_at
      ? new Date(p.scheduled_at).toLocaleString("bg-BG", { dateStyle: "medium", timeStyle: "short" })
      : p.published_at
        ? new Date(p.published_at).toLocaleString("bg-BG", { dateStyle: "medium", timeStyle: "short" })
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
    creativeUrl: p.asset_url ?? undefined,
  };
}

export default async function SocialPage() {
  const dbPosts = await getSocialPosts(30);
  const posts: PostCardData[] = dbPosts.map(toCard);
  const ready = posts.filter((p) => p.status === "approved" || p.status === "scheduled").length;
  const drafts = posts.filter((p) => p.status === "drafted").length;
  return (
    <>
      <PageHeader
        eyebrow="Социални"
        title="Съдържание и публикуване"
        description="Готови сценарии за Facebook, Instagram и TikTok с тон, който пасва на бранда."
        actions={
          <>
            <Button variant="secondary" size="sm">
              <Icons.calendar /> Календар
            </Button>
            <Button size="sm">
              <Icons.sparkles /> Нов пост
            </Button>
          </>
        }
      />

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile
          variant="primary"
          label="Готови за публикуване"
          value={String(ready)}
          hint="одобрени + насрочени"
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
        <StatTile
          label="Обхват този месец"
          value="—"
          hint="след първите публикации"
          icon={Icons.trendUp}
          accent="success"
        />
        <StatTile
          label="Спестени часове"
          value="—"
          hint="срещу ръчно писане"
          icon={Icons.clock}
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
            <Button variant="ghost" size="sm">
              <Icons.filter /> Канал
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {posts.length === 0 ? (
              <EmptyState
                icon={Icons.sparkles}
                title="Все още няма публикации"
                description="Генерирай съдържание от Видео студио или създай ръчен пост — той ще се появи тук."
              />
            ) : (
              posts.map((post) => <PostCard key={post.id} post={post} />)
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
              <SectionLabel>Гласа</SectionLabel>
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
                  Препоръки за хранене, не повод
                </li>
              </ul>
              <Button variant="ghost" size="sm" className="w-full">
                <Icons.cog /> Настрой тон
              </Button>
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
              <div className="flex items-center justify-between text-sm">
                <span className="text-cream-faint">Среден хук скор</span>
                <span className="text-cream-faint mono-num">—</span>
              </div>
              <div className="h-2 rounded-full bg-surface-2 overflow-hidden" />
              <p className="text-xs text-cream-faint">
                Ще се появи след първите публикации с инсайт данни от Meta/TikTok.
              </p>
            </CardContent>
          </Card>
        </div>
      </section>
    </>
  );
}
