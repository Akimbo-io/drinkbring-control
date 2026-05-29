import { PageHeader, SectionLabel } from "@/components/ui/sectiontitle";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { StatTile } from "@/components/dashboard/stat-tile";

type MailCategory = "urgent" | "supplier" | "lead" | "operational" | "noise";

const categoryMeta: Record<
  MailCategory,
  { tone: "danger" | "brass" | "success" | "info" | "neutral"; label: string }
> = {
  urgent: { tone: "danger", label: "Спешно" },
  supplier: { tone: "brass", label: "Доставчик" },
  lead: { tone: "success", label: "Лид" },
  operational: { tone: "info", label: "Оперативно" },
  noise: { tone: "neutral", label: "Шум" },
};

const messages: {
  id: string;
  from: string;
  subject: string;
  preview: string;
  when: string;
  category: MailCategory;
  draftReady: boolean;
}[] = [
  {
    id: "m1",
    from: "Иво Тодоров, Винарска изба Драгомир",
    subject: "Re: Доставка Pinot Noir 2022",
    preview:
      "Имаме 96 бутилки от партидата, която питаш. Цена остава 22.40 лв на едро. Готови за товарене петък.",
    when: "преди 12 мин",
    category: "supplier",
    draftReady: true,
  },
  {
    id: "m2",
    from: "Wei Lin, Eastern Spirits SG",
    subject: "Bulgarian whisky import inquiry",
    preview:
      "Hi Plamen, our team is reviewing your single-malt portfolio. Could you confirm FOB Burgas pricing for 24 cases?",
    when: "преди 38 мин",
    category: "lead",
    draftReady: true,
  },
  {
    id: "m3",
    from: "Спедитор Рапид Карго",
    subject: "ВАЖНО: Закъснение на пратка #4421",
    preview:
      "Камионът от Гърция е спрян за проверка на границата. Очакваме отлагане 48 часа. Моля потвърдете дали да изместим клиента.",
    when: "преди 1 ч",
    category: "urgent",
    draftReady: false,
  },
  {
    id: "m4",
    from: "Macallan Distribution EU",
    subject: "Allocation Q3 2026: Macallan 18, 25, Edition Series",
    preview:
      "Below is your Q3 allocation. Please confirm acceptance within 5 business days to lock pricing.",
    when: "преди 2 ч",
    category: "supplier",
    draftReady: true,
  },
  {
    id: "m5",
    from: "CloudCart support",
    subject: "Профил активен, нови продукти бекъп",
    preview:
      "Ежедневен бекъп на каталога ви е изпълнен успешно. 2,148 продукта, 8.4 GB.",
    when: "преди 3 ч",
    category: "operational",
    draftReady: false,
  },
  {
    id: "m6",
    from: "newsletter@drinks-international.com",
    subject: "Top 50 spirits 2026 longlist",
    preview:
      "Each year we feature the most respected spirits brands from around the world.",
    when: "преди 6 ч",
    category: "noise",
    draftReady: false,
  },
];

export default function MailPage() {
  return (
    <>
      <PageHeader
        eyebrow="Поща"
        title="Личен агент за Пламен"
        description="Категоризация, отговори и спешни сигнали преди да стигнат до телефона ти."
        actions={
          <>
            <Button variant="secondary" size="sm">
              <Icons.refresh /> Синхронизирай
            </Button>
            <Button size="sm">
              <Icons.link /> Свържи Gmail
            </Button>
          </>
        }
      />

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile
          variant="primary"
          label="Спешни"
          value="7"
          hint="чакат твоето око"
          icon={Icons.bell}
          accent="oxblood"
        />
        <StatTile
          label="Чернови готови"
          value="23"
          hint="AI написа, ти само пращаш"
          icon={Icons.pen}
          accent="brass"
        />
        <StatTile
          label="Архивирани автоматично"
          value="186"
          hint="този месец"
          icon={Icons.shield}
          accent="success"
        />
        <StatTile
          label="Спестено време"
          value="14ч"
          hint="за последните 7 дни"
          icon={Icons.clock}
          trend={{ value: "+3ч", direction: "up" }}
        />
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Подредена входяща</CardTitle>
              <CardDescription>
                По приоритет, не по време. Спешните вървят отгоре.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm">
                <Icons.filter /> Категория
              </Button>
              <Button variant="ghost" size="sm">
                <Icons.search /> Търси
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            {messages.map((m) => {
              const cat = categoryMeta[m.category];
              return (
                <article
                  key={m.id}
                  className={
                    "rounded-md border border-line bg-surface/40 p-4 hover:bg-surface-2/60 transition-colors " +
                    (m.category === "urgent"
                      ? "border-l-2 border-l-oxblood-strong"
                      : "")
                  }
                >
                  <header className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <Badge tone={cat.tone}>{cat.label}</Badge>
                      <span className="text-sm text-cream truncate">
                        {m.from}
                      </span>
                    </div>
                    <span className="text-[11px] text-cream-faint shrink-0">
                      {m.when}
                    </span>
                  </header>
                  <h3 className="text-sm font-medium text-cream mt-2">
                    {m.subject}
                  </h3>
                  <p className="text-xs text-cream-muted mt-1 line-clamp-2 leading-relaxed">
                    {m.preview}
                  </p>
                  <footer className="flex items-center gap-2 mt-3">
                    {m.draftReady ? (
                      <Button size="sm">
                        <Icons.sparkles /> Прегледай чернова
                      </Button>
                    ) : (
                      <Button size="sm" variant="secondary">
                        <Icons.pen /> Отговори
                      </Button>
                    )}
                    <Button size="sm" variant="ghost">
                      <Icons.mailOpen /> Отвори
                    </Button>
                    <Button size="sm" variant="ghost">
                      <Icons.trash /> Архив
                    </Button>
                  </footer>
                </article>
              );
            })}
          </CardContent>
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Категории на AI</CardTitle>
                <CardDescription>
                  Какво смята за важно и какво за шум
                </CardDescription>
              </div>
              <Icons.workflow className="text-brass size-5" />
            </CardHeader>
            <CardContent className="space-y-3">
              <SectionLabel>Активни</SectionLabel>
              <ul className="space-y-2 text-xs text-cream-muted">
                <li className="flex items-center justify-between">
                  <span>Спешни</span>
                  <span className="text-danger mono-num">7</span>
                </li>
                <li className="flex items-center justify-between">
                  <span>Доставчици</span>
                  <span className="text-brass mono-num">14</span>
                </li>
                <li className="flex items-center justify-between">
                  <span>Лидове</span>
                  <span className="text-success mono-num">9</span>
                </li>
                <li className="flex items-center justify-between">
                  <span>Оперативни</span>
                  <span className="text-info mono-num">22</span>
                </li>
                <li className="flex items-center justify-between">
                  <span>Шум (архив)</span>
                  <span className="text-cream-faint mono-num">186</span>
                </li>
              </ul>
              <Button variant="ghost" size="sm" className="w-full">
                <Icons.cog /> Правила за категоризация
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Подпис на Пламен</CardTitle>
                <CardDescription>За черновите</CardDescription>
              </div>
              <Icons.user className="text-brass size-5" />
            </CardHeader>
            <CardContent className="space-y-2">
              <div className="rounded-md bg-ink-2 border border-line p-3 text-xs text-cream-muted leading-relaxed font-serif">
                <div className="text-cream">Пламен Костов</div>
                <div className="text-cream-faint">Управител, DrinkBring.com</div>
                <div className="text-cream-faint mt-1 mono-num">
                  +359 888 555 222
                </div>
              </div>
              <Button variant="ghost" size="sm" className="w-full">
                <Icons.edit /> Промени подписа
              </Button>
            </CardContent>
          </Card>
        </div>
      </section>
    </>
  );
}
