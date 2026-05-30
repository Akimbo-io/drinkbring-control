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
import { EmptyState } from "@/components/ui/empty";
import { getMailMessages, type MailCategory } from "@/lib/mail";

const categoryMeta: Record<
  MailCategory,
  { tone: "danger" | "brass" | "success" | "info" | "neutral"; label: string }
> = {
  complaint: { tone: "danger", label: "Жалба" },
  supplier: { tone: "brass", label: "Доставчик" },
  inquiry: { tone: "success", label: "Запитване" },
  order: { tone: "info", label: "Поръчка" },
  marketing: { tone: "neutral", label: "Маркетинг" },
  other: { tone: "neutral", label: "Друго" },
};

function rel(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `преди ${Math.max(1, mins)} мин`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `преди ${hrs} ч`;
  return `преди ${Math.floor(hrs / 24)} д`;
}

export default async function MailPage() {
  const messages = await getMailMessages(30);
  const urgent = messages.filter(
    (m) => m.category === "complaint" || m.importance >= 1,
  ).length;
  const draftsReady = messages.filter((m) => !!m.ai_action).length;

  // Real category counts derived from the same window we're rendering.
  const byCategory = {
    complaint: messages.filter((m) => m.category === "complaint").length,
    supplier:  messages.filter((m) => m.category === "supplier").length,
    inquiry:   messages.filter((m) => m.category === "inquiry").length,
    order:     messages.filter((m) => m.category === "order").length,
    marketing: messages.filter((m) => m.category === "marketing").length,
  };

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
          value={String(urgent)}
          hint="чакат твоето око"
          icon={Icons.bell}
          accent="oxblood"
        />
        <StatTile
          label="Чернови готови"
          value={String(draftsReady)}
          hint="AI написа, ти само пращаш"
          icon={Icons.pen}
          accent="brass"
        />
        <StatTile
          label="Архивирани"
          value={String(messages.filter((m) => m.status === "archived").length)}
          hint="този месец"
          icon={Icons.shield}
          accent="success"
        />
        <StatTile
          label="Общо съобщения"
          value={String(messages.length)}
          hint="последните 30"
          icon={Icons.clock}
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
            {messages.length === 0 ? (
              <EmptyState
                icon={Icons.inbox}
                title="Входящата кутия е празна"
                description="Свържи Gmail на Пламен — AI ще започне да категоризира съобщенията тук."
              />
            ) : (
              messages.map((m) => {
                const cat = categoryMeta[m.category];
                const isUrgent = m.category === "complaint" || m.importance >= 1;
                const draftReady = !!m.ai_action;
                return (
                  <article
                    key={m.id}
                    className={
                      "rounded-md border border-line bg-surface/40 p-4 hover:bg-surface-2/60 transition-colors " +
                      (isUrgent ? "border-l-2 border-l-oxblood-strong" : "")
                    }
                  >
                    <header className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <Badge tone={cat.tone}>{cat.label}</Badge>
                        <span className="text-sm text-cream truncate">
                          {m.from_name ?? m.from_email}
                        </span>
                      </div>
                      <span className="text-[11px] text-cream-faint shrink-0">
                        {rel(m.received_at)}
                      </span>
                    </header>
                    <h3 className="text-sm font-medium text-cream mt-2">
                      {m.subject ?? "(без тема)"}
                    </h3>
                    <p className="text-xs text-cream-muted mt-1 line-clamp-2 leading-relaxed">
                      {m.ai_summary ?? m.preview ?? ""}
                    </p>
                    <footer className="flex items-center gap-2 mt-3">
                      {draftReady ? (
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
              })
            )}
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
              <SectionLabel>Последните {messages.length}</SectionLabel>
              <ul className="space-y-2 text-xs text-cream-muted">
                <li className="flex items-center justify-between">
                  <span>Жалби</span>
                  <span className="text-danger mono-num">{byCategory.complaint}</span>
                </li>
                <li className="flex items-center justify-between">
                  <span>Доставчици</span>
                  <span className="text-brass mono-num">{byCategory.supplier}</span>
                </li>
                <li className="flex items-center justify-between">
                  <span>Запитвания</span>
                  <span className="text-success mono-num">{byCategory.inquiry}</span>
                </li>
                <li className="flex items-center justify-between">
                  <span>Поръчки</span>
                  <span className="text-info mono-num">{byCategory.order}</span>
                </li>
                <li className="flex items-center justify-between">
                  <span>Маркетинг / шум</span>
                  <span className="text-cream-faint mono-num">{byCategory.marketing}</span>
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
