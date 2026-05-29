import Link from "next/link";
import { PageHeader, SectionLabel } from "@/components/ui/sectiontitle";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { StatTile } from "@/components/dashboard/stat-tile";
import { Table, THead, Tr, Th, TBody, Td } from "@/components/ui/table";

export default function PulsePage() {
  return (
    <>
      <PageHeader
        eyebrow="Пулс"
        title="Добре дошла, Фрина"
        description="Това, което си струва вниманието ти днес: каталог, конкуренти и нови сделки."
        actions={
          <>
            <Button variant="secondary" size="sm">
              <Icons.calendar /> Този месец
            </Button>
            <Button size="sm">
              <Icons.sparkles /> Дай ми сценарий
            </Button>
          </>
        }
      />

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile
          variant="primary"
          label="Активни продукти"
          value="2,148"
          hint="каталог в CloudCart"
          icon={Icons.boxes}
          trend={{ value: "+12 днес", direction: "up" }}
        />
        <StatTile
          label="Чакат качване"
          value="400"
          hint="готови за AI обогатяване"
          icon={Icons.packagePlus}
          accent="warning"
          trend={{ value: "0 заети", direction: "flat" }}
        />
        <StatTile
          label="Под цената ни"
          value="17"
          hint="конкуренти ни бият днес"
          icon={Icons.radar}
          accent="oxblood"
          trend={{ value: "+3 от вчера", direction: "down" }}
        />
        <StatTile
          label="Експорт лидове"
          value="84"
          hint="нови за последните 7 дни"
          icon={Icons.globe}
          accent="success"
          trend={{ value: "+22%", direction: "up" }}
        />
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Конкурентна цена днес</CardTitle>
              <CardDescription>
                Top 5 продукти, които струват внимание. Натисни „Изравни" за моментална
                корекция, или „Дръпни" за стратегическо надценяване.
              </CardDescription>
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/competitors">
                Виж всички <Icons.arrowUpRight />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="pt-0">
            <Table>
              <THead>
                <Tr>
                  <Th>Продукт</Th>
                  <Th>Нашата</Th>
                  <Th>Най-ниска у конкурента</Th>
                  <Th>Разлика</Th>
                  <Th className="text-right">Действие</Th>
                </Tr>
              </THead>
              <TBody>
                {samplePriceRows.map((row) => (
                  <Tr key={row.sku}>
                    <Td>
                      <div className="font-medium text-cream">{row.name}</div>
                      <div className="text-[11px] text-cream-faint">{row.sku}</div>
                    </Td>
                    <Td className="tabular-nums">{row.ours} лв</Td>
                    <Td>
                      <div className="tabular-nums">{row.lowest} лв</div>
                      <div className="text-[11px] text-cream-faint">{row.lowestShop}</div>
                    </Td>
                    <Td>
                      <Badge tone={row.delta.startsWith("-") ? "danger" : "success"}>
                        {row.delta}
                      </Badge>
                    </Td>
                    <Td className="text-right">
                      <Button size="sm" variant="secondary">
                        Изравни
                      </Button>
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Календар на съдържанието</CardTitle>
              <CardDescription>Следващите 7 дни</CardDescription>
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/social">
                Открий <Icons.arrowUpRight />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {upcomingPosts.map((p) => (
              <div
                key={p.id}
                className="flex items-start gap-3 rounded-md border border-line bg-surface-2/40 p-3 hover:bg-surface-2/80 transition-colors"
              >
                <div className="rounded-md bg-brass/10 border border-brass/30 p-2">
                  <Icons.sparkles className="size-3.5 text-brass" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 text-[11px] text-cream-faint">
                    <span>{p.when}</span>
                    <span>·</span>
                    <span className="uppercase tracking-wider">{p.channel}</span>
                  </div>
                  <p className="text-sm text-cream mt-0.5 line-clamp-2">{p.title}</p>
                </div>
                <Badge tone={p.status === "drafted" ? "brass" : "success"}>
                  {p.status === "drafted" ? "чернова" : "одобрен"}
                </Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      </section>

      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Каталог</CardTitle>
              <CardDescription>400 продукта чакат описание</CardDescription>
            </div>
            <Icons.boxes className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="h-2 rounded-full bg-surface-2 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-brass to-brass-glow"
                style={{ width: "82%" }}
              />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-cream-faint">1,748 / 2,148 готови</span>
              <span className="text-brass">82%</span>
            </div>
            <Button variant="secondary" size="sm" className="w-full" asChild>
              <Link href="/catalog">
                <Icons.wand /> Стартирай AI обогатяване
              </Link>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Експорт сделки</CardTitle>
              <CardDescription>В отворен разговор: 12</CardDescription>
            </div>
            <Icons.globe className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-3">
            <SectionLabel>Топ пазари</SectionLabel>
            <ul className="space-y-2 text-sm">
              {topMarkets.map((m) => (
                <li key={m.country} className="flex items-center justify-between">
                  <span className="text-cream">{m.country}</span>
                  <span className="text-cream-faint tabular-nums">{m.leads} лида</span>
                </li>
              ))}
            </ul>
            <Button variant="secondary" size="sm" className="w-full" asChild>
              <Link href="/export">
                <Icons.send /> Open Export
              </Link>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Поща на Пламен</CardTitle>
              <CardDescription>Подреден от AI</CardDescription>
            </div>
            <Icons.inbox className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-md border border-line bg-ink-2 p-2">
                <div className="display text-xl text-cream">7</div>
                <div className="text-[10px] uppercase tracking-wider text-cream-faint">
                  Спешни
                </div>
              </div>
              <div className="rounded-md border border-line bg-ink-2 p-2">
                <div className="display text-xl text-cream">23</div>
                <div className="text-[10px] uppercase tracking-wider text-cream-faint">
                  Чернови
                </div>
              </div>
              <div className="rounded-md border border-line bg-ink-2 p-2">
                <div className="display text-xl text-cream">14</div>
                <div className="text-[10px] uppercase tracking-wider text-cream-faint">
                  Спестено ч.
                </div>
              </div>
            </div>
            <Button variant="secondary" size="sm" className="w-full" asChild>
              <Link href="/mail">
                <Icons.mail /> Отвори поща
              </Link>
            </Button>
          </CardContent>
        </Card>
      </section>
    </>
  );
}

const samplePriceRows = [
  {
    sku: "WHK-MAC18-700",
    name: "Macallan 18 Sherry Oak",
    ours: "459.00",
    lowest: "449.00",
    lowestShop: "whiskystore.bg",
    delta: "-10.00",
  },
  {
    sku: "WHK-HIB17-700",
    name: "Hibiki 17 Year Old",
    ours: "619.00",
    lowest: "599.00",
    lowestShop: "didico.bg",
    delta: "-20.00",
  },
  {
    sku: "VOD-BEL-1L",
    name: "Beluga Noble 1L",
    ours: "78.50",
    lowest: "82.00",
    lowestShop: "sid-shop.com",
    delta: "+3.50",
  },
  {
    sku: "WIN-BAR-MED",
    name: "Barolo Medoro 2018",
    ours: "129.00",
    lowest: "127.00",
    lowestShop: "partydrinks.bg",
    delta: "-2.00",
  },
  {
    sku: "JGR-ORG-1L",
    name: "Jägermeister Orange 1L",
    ours: "38.90",
    lowest: "37.50",
    lowestShop: "drinkstrade.bg",
    delta: "-1.40",
  },
];

const upcomingPosts = [
  {
    id: "1",
    when: "утре 09:00",
    channel: "Instagram",
    status: "approved" as const,
    title: "Бойлър за чаши — кой алкохол изисква предварително изстудяване?",
  },
  {
    id: "2",
    when: "утре 18:30",
    channel: "Facebook",
    status: "drafted" as const,
    title: "Hibiki 17 — защо японското уиски е школа сама по себе си.",
  },
  {
    id: "3",
    when: "сряда 12:00",
    channel: "TikTok",
    status: "drafted" as const,
    title: 'Серия „Бутилка под ръкавица" с отваряне на Macallan 18.',
  },
  {
    id: "4",
    when: "четвъртък 19:00",
    channel: "Instagram",
    status: "approved" as const,
    title: "Коктейл петък: Penicillin (с Talisker 10 и мед).",
  },
];

const topMarkets = [
  { country: "Сингапур", leads: 12 },
  { country: "САЩ", leads: 9 },
  { country: "Хонконг", leads: 6 },
  { country: "ОАЕ", leads: 5 },
];
