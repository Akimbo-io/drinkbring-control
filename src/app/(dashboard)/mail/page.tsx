import { PageHeader } from "@/components/ui/sectiontitle";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { StatTile } from "@/components/dashboard/stat-tile";
import { EmptyState } from "@/components/ui/empty";
import { FeatureState, DataErrorState } from "@/components/ui/feature-state";
import {
  getMailMessages,
  getMailStatsResult,
  type MailCategory,
} from "@/lib/mail";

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
  const [messagesRes, statsRes] = await Promise.all([
    getMailMessages(30),
    getMailStatsResult(),
  ]);
  const messages = messagesRes.ok ? messagesRes.data : [];
  const stats = statsRes.ok
    ? statsRes.data
    : { urgent: 0, draftsReady: 0, archived: 0, total: 0 };
  const loadFailed = !messagesRes.ok || !statsRes.ok;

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
        description="Тук ще виждаш категоризирани писма, чернови за отговор и спешни сигнали."
      />

      <FeatureState
        title="Пощата още не е свързана"
        description="Тук ще виждаш писмата на Пламен, подредени от AI — спешните най-отгоре. Свързването на Gmail се прави еднократно от Anchor Media."
      />

      {loadFailed ? <DataErrorState /> : null}

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile
          variant="primary"
          label="Спешни"
          value={String(stats.urgent)}
          hint="чакат твоето око"
          icon={Icons.bell}
          accent="oxblood"
        />
        <StatTile
          label="Чернови готови"
          value={String(stats.draftsReady)}
          hint="AI написа, ти само пращаш"
          icon={Icons.pen}
          accent="brass"
        />
        <StatTile
          label="Архивирани"
          value={String(stats.archived)}
          hint="общо"
          icon={Icons.shield}
          accent="success"
        />
        <StatTile
          label="Общо съобщения"
          value={String(stats.total)}
          hint="всички писма"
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
            <Icons.inbox className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-2">
            {!messagesRes.ok ? (
              <DataErrorState />
            ) : messages.length === 0 ? (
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
                    {draftReady ? (
                      <footer className="mt-3">
                        <Badge tone="brass">AI чернова готова</Badge>
                      </footer>
                    ) : null}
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
              {/* h4 (not SectionLabel/h2): keeps heading order under the h3 CardTitle */}
              <h4 className="text-[11px] uppercase tracking-[0.16em] text-cream-faint mb-3">
                Последните {messages.length}
              </h4>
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
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Примерен подпис (още не е активен)</CardTitle>
                <CardDescription>За черновите</CardDescription>
              </div>
              <Icons.user className="text-brass size-5" />
            </CardHeader>
            <CardContent className="space-y-2">
              <div className="rounded-md bg-ink-2 border border-line p-3 text-xs text-cream-muted leading-relaxed font-serif">
                <div className="text-cream">Пламен Костов</div>
                <div className="text-cream-faint">Управител, DrinkBring.com</div>
              </div>
            </CardContent>
          </Card>
        </div>
      </section>
    </>
  );
}
