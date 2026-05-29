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

type LeadStage = "new" | "outreach" | "replied" | "negotiating" | "closed_won";

const stageMeta: Record<
  LeadStage,
  { tone: "neutral" | "brass" | "info" | "warning" | "success"; label: string }
> = {
  new: { tone: "neutral", label: "Нов" },
  outreach: { tone: "brass", label: "Изпратено" },
  replied: { tone: "info", label: "Отговорил" },
  negotiating: { tone: "warning", label: "В преговори" },
  closed_won: { tone: "success", label: "Затворен" },
};

const leads: {
  id: string;
  company: string;
  country: string;
  contact: string;
  role: string;
  interest: string;
  stage: LeadStage;
  potential: string;
}[] = [
  {
    id: "l1",
    company: "Eastern Spirits SG",
    country: "Сингапур",
    contact: "Wei Lin",
    role: "Buyer",
    interest: "Single malt portfolio",
    stage: "negotiating",
    potential: "€48k",
  },
  {
    id: "l2",
    company: "Pacific Cellars",
    country: "САЩ",
    contact: "James Cooper",
    role: "Procurement Lead",
    interest: "Bulgarian wines",
    stage: "replied",
    potential: "€22k",
  },
  {
    id: "l3",
    company: "Royal Hong Kong Bar",
    country: "Хонконг",
    contact: "Mei Tan",
    role: "Beverage Director",
    interest: "Rare whisky lot",
    stage: "outreach",
    potential: "€31k",
  },
  {
    id: "l4",
    company: "Dubai Fine Liquor",
    country: "ОАЕ",
    contact: "Adel Naser",
    role: "Owner",
    interest: "Mixed portfolio",
    stage: "new",
    potential: "€18k",
  },
  {
    id: "l5",
    company: "Tokyo Cask Co.",
    country: "Япония",
    contact: "Sora Yamada",
    role: "Director",
    interest: "Bulgarian craft gin",
    stage: "closed_won",
    potential: "€14k",
  },
  {
    id: "l6",
    company: "Nordic Bottlers",
    country: "Норвегия",
    contact: "Lars Bo",
    role: "Head of Spirits",
    interest: "Rakia line",
    stage: "outreach",
    potential: "€9k",
  },
];

const markets = [
  { country: "Сингапур", leads: 12, value: "€72k" },
  { country: "САЩ", leads: 9, value: "€44k" },
  { country: "Хонконг", leads: 6, value: "€38k" },
  { country: "ОАЕ", leads: 5, value: "€26k" },
  { country: "Япония", leads: 4, value: "€19k" },
  { country: "Норвегия", leads: 3, value: "€11k" },
];

export default function ExportPage() {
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
          value="84"
          hint="последните 7 дни"
          icon={Icons.users}
          accent="success"
          trend={{ value: "+22%", direction: "up" }}
        />
        <StatTile
          label="В преговори"
          value="11"
          hint="отвори се пайплайн"
          icon={Icons.workflow}
          accent="brass"
        />
        <StatTile
          label="Потенциал"
          value="€210k"
          hint="претеглена стойност"
          icon={Icons.dollar}
          accent="success"
        />
        <StatTile
          label="Затворени"
          value="3"
          hint="този месец"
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
            <Table>
              <THead>
                <Tr>
                  <Th>Компания</Th>
                  <Th>Контакт</Th>
                  <Th>Интерес</Th>
                  <Th>Етап</Th>
                  <Th className="text-right">Потенциал</Th>
                  <Th className="text-right">Действие</Th>
                </Tr>
              </THead>
              <TBody>
                {leads.map((lead) => {
                  const stage = stageMeta[lead.stage];
                  return (
                    <Tr key={lead.id}>
                      <Td>
                        <div className="font-medium text-cream">
                          {lead.company}
                        </div>
                        <div className="text-[11px] text-cream-faint">
                          {lead.country}
                        </div>
                      </Td>
                      <Td>
                        <div className="text-cream text-sm">{lead.contact}</div>
                        <div className="text-[11px] text-cream-faint">
                          {lead.role}
                        </div>
                      </Td>
                      <Td className="text-cream-muted">{lead.interest}</Td>
                      <Td>
                        <Badge tone={stage.tone}>{stage.label}</Badge>
                      </Td>
                      <Td className="text-right tabular-nums text-cream">
                        {lead.potential}
                      </Td>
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
              {markets.map((m) => (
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
              ))}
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
