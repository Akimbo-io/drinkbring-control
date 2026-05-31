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
import { Table, THead, Tr, Th, TBody, Td } from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty";
import { getExportLeads, getExportMarkets, type LeadStage } from "@/lib/export";

const stageMeta: Record<
  LeadStage,
  { tone: "neutral" | "brass" | "info" | "warning" | "success"; label: string }
> = {
  new: { tone: "neutral", label: "Нов" },
  qualifying: { tone: "brass", label: "Квалифициране" },
  sample_sent: { tone: "info", label: "Изпратена мостра" },
  negotiation: { tone: "warning", label: "В преговори" },
  won: { tone: "success", label: "Затворен" },
  lost: { tone: "neutral", label: "Загубен" },
};

export default async function ExportPage() {
  const [leads, dbMarkets] = await Promise.all([
    getExportLeads(50),
    getExportMarkets(),
  ]);

  const active = leads.filter((l) => l.stage !== "won" && l.stage !== "lost").length;
  const inNeg = leads.filter((l) => l.stage === "negotiation").length;
  const won = leads.filter((l) => l.stage === "won").length;
  const potentialEur = leads.reduce((s, l) => s + (l.value_eur ?? 0), 0);
  const potentialLabel =
    potentialEur >= 1000 ? `€${(potentialEur / 1000).toFixed(0)}k` : `€${potentialEur.toFixed(0)}`;

  // Compose "top markets" by lead count + total value
  const marketStats = new Map<string, { leads: number; value: number; name: string }>();
  for (const m of dbMarkets) marketStats.set(m.id, { leads: 0, value: 0, name: m.name });
  for (const l of leads) {
    if (!l.market_id) continue;
    const e = marketStats.get(l.market_id);
    if (!e) continue;
    e.leads += 1;
    e.value += l.value_eur ?? 0;
  }
  const markets = [...marketStats.values()]
    .sort((a, b) => b.leads - a.leads)
    .slice(0, 6)
    .map((m) => ({
      country: m.name,
      leads: m.leads,
      value: m.value >= 1000 ? `€${(m.value / 1000).toFixed(0)}k` : `€${m.value.toFixed(0)}`,
    }));

  return (
    <>
      <PageHeader
        eyebrow="Експорт"
        title="B2B доставчици и купувачи"
        description="Намираме партньори по свят. AI пише първото съобщение, ти потвърждаваш, той следи отговорите."
        actions={
          <>
            <Button variant="secondary" size="sm">
              <Icons.download /> Свали CSV
            </Button>
            <Button size="sm">
              <Icons.target /> Намери лидове
            </Button>
          </>
        }
      />

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile
          variant="primary"
          label="Активни лидове"
          value={String(active)}
          hint="отворен пайплайн"
          icon={Icons.users}
          accent="success"
        />
        <StatTile
          label="В преговори"
          value={String(inNeg)}
          hint="близо до затваряне"
          icon={Icons.workflow}
          accent="brass"
        />
        <StatTile
          label="Потенциал"
          value={potentialLabel}
          hint="претеглена стойност"
          icon={Icons.dollar}
          accent="success"
        />
        <StatTile
          label="Затворени"
          value={String(won)}
          hint="спечелени общо"
          icon={Icons.trophy}
        />
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Пайплайн на лидове</CardTitle>
              <CardDescription>
                По етап на разговор. Кликни ред за пълна история и предложен
                отговор.
              </CardDescription>
            </div>
            <Button variant="ghost" size="sm">
              <Icons.filter /> Етап
            </Button>
          </CardHeader>
          <CardContent className="pt-0">
            {leads.length === 0 ? (
              <EmptyState
                icon={Icons.target}
                title="Все още няма лидове"
                description="Стартирай търсене на B2B купувачи — AI ще започне да попълва пайплайна тук."
              />
            ) : (
              <Table>
                <THead>
                  <Tr>
                    <Th>Компания</Th>
                    <Th>Контакт</Th>
                    <Th>Бележки</Th>
                    <Th>Етап</Th>
                    <Th className="text-right">Потенциал</Th>
                    <Th className="text-right">Действие</Th>
                  </Tr>
                </THead>
                <TBody>
                  {leads.map((lead) => {
                    const stage = stageMeta[lead.stage];
                    const potential =
                      lead.value_eur != null
                        ? lead.value_eur >= 1000
                          ? `€${(lead.value_eur / 1000).toFixed(0)}k`
                          : `€${lead.value_eur.toFixed(0)}`
                        : "—";
                    return (
                      <Tr key={lead.id}>
                        <Td>
                          <div className="font-medium text-cream">{lead.company}</div>
                          <div className="text-[11px] text-cream-faint">
                            {lead.market_id ?? "—"}
                          </div>
                        </Td>
                        <Td>
                          <div className="text-cream text-sm">
                            {lead.contact_name ?? lead.email ?? "—"}
                          </div>
                          <div className="text-[11px] text-cream-faint">
                            {lead.email ?? ""}
                          </div>
                        </Td>
                        <Td className="text-cream-muted">{lead.notes ?? "—"}</Td>
                        <Td>
                          <Badge tone={stage.tone}>{stage.label}</Badge>
                        </Td>
                        <Td className="text-right tabular-nums text-cream">{potential}</Td>
                        <Td className="text-right">
                          {lead.stage === "new" ? (
                            <Button size="sm">
                              <Icons.send /> Пиши
                            </Button>
                          ) : (
                            <Button size="sm" variant="secondary">
                              <Icons.eye /> Отвори
                            </Button>
                          )}
                        </Td>
                      </Tr>
                    );
                  })}
                </TBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Топ пазари</CardTitle>
                <CardDescription>По брой активни лидове</CardDescription>
              </div>
              <Icons.globe className="text-brass size-5" />
            </CardHeader>
            <CardContent className="space-y-2">
              {markets.length === 0 ? (
                <EmptyState
                  icon={Icons.globe}
                  title="Няма пазари"
                  description="Добави целеви пазари в 'export_markets'."
                />
              ) : (
                markets.map((m) => (
                  <div
                    key={m.country}
                    className="flex items-center justify-between border-b border-line/60 last:border-0 pb-2 last:pb-0"
                  >
                    <span className="text-cream text-sm">{m.country}</span>
                    <div className="text-right">
                      <div className="text-cream tabular-nums text-sm">
                        {m.leads} лида
                      </div>
                      <div className="text-[10px] text-brass tabular-nums">
                        {m.value}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Outreach шаблон</CardTitle>
                <CardDescription>EN, бран-консистентен</CardDescription>
              </div>
              <Icons.mail className="text-brass size-5" />
            </CardHeader>
            <CardContent className="space-y-3">
              <SectionLabel>Активни хукове</SectionLabel>
              <ul className="space-y-1.5 text-xs text-cream-muted">
                <li>· Кратко въведение, единствена реколта</li>
                <li>· Цена FOB Бургас, минимум 12 каси</li>
                <li>· Линк към продуктов каталог</li>
              </ul>
              <Button variant="ghost" size="sm" className="w-full">
                <Icons.edit /> Редактирай
              </Button>
            </CardContent>
          </Card>
        </div>
      </section>
    </>
  );
}
