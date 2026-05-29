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

const posts: PostCardData[] = [
  {
    id: "1",
    when: "Утре, 09:00",
    channel: "Instagram",
    status: "approved",
    title: "Бойлър за чаши: кой алкохол изисква предварително изстудяване?",
    body: "Сингъл малц се пие на стайна температура. Шампанско, ром, текила пият от изстудена чаша. Кратък гайд за дома.",
    metric: "Reach ~12k",
  },
  {
    id: "2",
    when: "Утре, 18:30",
    channel: "Facebook",
    status: "drafted",
    title: "Hibiki 17 и защо японското уиски е школа сама по себе си.",
    body: "Бленд на три дестилерии. Школата на тишината срещу шотландската школа на огъня. Истории и нос.",
    creativeUrl: "/creatives/post-2-hibiki.png",
    creativeAlt: "Hibiki 17 студио продуктов кадър",
  },
  {
    id: "3",
    when: "Сряда, 12:00",
    channel: "TikTok",
    status: "scheduled",
    title: "Серия „Бутилка под ръкавица\": Macallan 18, без надценяване.",
    body: "Бавно разопаковане, восък, нос, първи глътки. Звук от автентично изливане. Без коментар.",
    metric: "Хук: 1.4s",
    creativeUrl: "/creatives/post-3-macallan.png",
    creativeAlt: "Бутилка Macallan 18 под бяла памучна ръкавица",
  },
  {
    id: "4",
    when: "Четвъртък, 19:00",
    channel: "Instagram",
    status: "approved",
    title: "Коктейл петък: Penicillin с Talisker 10 и мед.",
    body: "Класика на Сам Рос. Талискер, лимон, джинджифил, мед. Един от трите ни септемврийски коктейли.",
    creativeUrl: "/creatives/post-4-penicillin.png",
    creativeAlt: "Penicillin коктейл с Talisker 10 на барплот",
  },
  {
    id: "5",
    when: "Петък, 11:00",
    channel: "Facebook",
    status: "drafted",
    title: "Защо Barolo иска чаша с широка купа и тесен ръб.",
    body: "Стъклото е инструмент. Купата събира уханието, ръбът го предава. Малка демонстрация в магазина.",
    creativeUrl: "/creatives/post-5-barolo.png",
    creativeAlt: "Barolo вино с широка купа",
  },
];

export default function SocialPage() {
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
          value="14"
          hint="следващите 7 дни"
          icon={Icons.send}
          accent="success"
        />
        <StatTile
          label="Чернови"
          value="9"
          hint="чакат одобрение"
          icon={Icons.pen}
          accent="brass"
        />
        <StatTile
          label="Обхват този месец"
          value="187k"
          hint="+22% спрямо април"
          icon={Icons.trendUp}
          accent="success"
          trend={{ value: "+22%", direction: "up" }}
        />
        <StatTile
          label="Спестени часове"
          value="34"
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
            {posts.map((post) => (
              <PostCard key={post.id} post={post} />
            ))}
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
                <span className="text-success mono-num">7.8 / 10</span>
              </div>
              <div className="h-2 rounded-full bg-surface-2 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-brass to-brass-glow"
                  style={{ width: "78%" }}
                />
              </div>
              <p className="text-xs text-cream-faint">
                Бенчмарк: 6.2 за категорията.
              </p>
            </CardContent>
          </Card>
        </div>
      </section>
    </>
  );
}
