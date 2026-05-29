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
import {
  COMPETITOR_SHOPS,
  mockCompetitorPrices,
  productById,
  shopName,
} from "@/lib/mock-data";

export default function CompetitorsPage() {
  const undercut = mockCompetitorPrices.filter((row) => {
    const lowest =
      row.prices[row.lowestId] ?? Number.POSITIVE_INFINITY;
    const us = row.prices.us ?? Number.POSITIVE_INFINITY;
    return lowest < us;
  }).length;

  const above = mockCompetitorPrices.length - undercut;
  const tracked = mockCompetitorPrices.length;
  const shops = COMPETITOR_SHOPS.length;

  return (
    <>
      <PageHeader
        eyebrow="Конкуренти"
        title="Ценова разузнаваща мрежа"
        description="12 онлайн магазина под едно око. Изненадите по цени се улавят в момента, в който се случват."
        actions={
          <>
            <Button variant="secondary" size="sm">
              <Icons.refresh /> Обнови
            </Button>
            <Button size="sm">
              <Icons.flag /> Сравни сега
            </Button>
          </>
        }
      />

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile
          variant="primary"
          label="Под нашата цена"
          value={String(undercut)}
          hint="конкуренти ни бият"
          icon={Icons.trendDown}
          accent="oxblood"
        />
        <StatTile
          label="Над нашата цена"
          value={String(above)}
          hint="ние сме конкурентни"
          icon={Icons.trendUp}
          accent="success"
        />
        <StatTile
          label="Следени продукти"
          value={String(tracked)}
          hint="ще скалираме до 2,148"
          icon={Icons.radar}
          accent="brass"
        />
        <StatTile
          label="Източници"
          value={String(shops)}
          hint="онлайн магазини"
          icon={Icons.globe}
        />
      </section>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Цени днес</CardTitle>
            <CardDescription>
              Сравнение по продукт спрямо най-ниската цена в мрежата.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm">
              <Icons.filter /> Категория
            </Button>
            <Button variant="secondary" size="sm">
              <Icons.download /> Свали отчет
            </Button>
          </div>
        </CardHeader>
        <CardContent className="pt-0">
          <Table>
            <THead>
              <Tr>
                <Th>Продукт</Th>
                <Th className="text-right">Нашата</Th>
                <Th className="text-right">Най-ниска</Th>
                <Th>Магазин</Th>
                <Th className="text-right">Разлика</Th>
                <Th className="text-right">Позиция</Th>
                <Th className="text-right">Действие</Th>
              </Tr>
            </THead>
            <TBody>
              {mockCompetitorPrices.map((row) => {
                const product = productById(row.productId);
                if (!product) return null;
                const us = row.prices.us ?? 0;
                const lowest = row.prices[row.lowestId] ?? 0;
                const diff = us - lowest;
                const undercutMe = diff > 0;
                return (
                  <Tr key={row.productId}>
                    <Td>
                      <div className="font-medium text-cream">
                        {product.name}
                      </div>
                      <div className="text-[11px] text-cream-faint mono-num">
                        {product.sku}
                      </div>
                    </Td>
                    <Td className="text-right tabular-nums text-cream">
                      {us.toFixed(2)} лв
                    </Td>
                    <Td className="text-right tabular-nums">
                      {lowest.toFixed(2)} лв
                    </Td>
                    <Td>
                      {row.lowestId === "us" ? (
                        <Badge tone="success">ние</Badge>
                      ) : (
                        <span className="text-cream-muted">
                          {shopName(row.lowestId)}
                        </span>
                      )}
                    </Td>
                    <Td className="text-right">
                      <Badge tone={undercutMe ? "danger" : "success"}>
                        {undercutMe ? "-" : "+"}
                        {Math.abs(diff).toFixed(2)} лв
                      </Badge>
                    </Td>
                    <Td className="text-right tabular-nums text-cream-muted">
                      {row.ourRank} / {row.totalShops}
                    </Td>
                    <Td className="text-right">
                      {undercutMe ? (
                        <Button size="sm" variant="secondary">
                          Изравни
                        </Button>
                      ) : (
                        <Button size="sm" variant="ghost">
                          <Icons.eye /> Виж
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

      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Следени магазини</CardTitle>
              <CardDescription>
                12 источника, дневен scrape, исторически архив 90 дни.
              </CardDescription>
            </div>
            <Icons.workflow className="text-brass size-5" />
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {COMPETITOR_SHOPS.map((shop) => (
                <div
                  key={shop.id}
                  className="flex items-center gap-2 rounded-md border border-line bg-surface/40 px-3 py-2"
                >
                  <span className="size-2 rounded-full bg-success" aria-hidden />
                  <div className="min-w-0">
                    <div className="text-sm text-cream truncate">
                      {shop.name}
                    </div>
                    <div className="text-[11px] text-cream-faint truncate mono-num">
                      {shop.domain}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Правила за реакция</CardTitle>
              <CardDescription>
                Когато конкурент ни бие, какво да правим
              </CardDescription>
            </div>
            <Icons.shield className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-3">
            <SectionLabel>Активни</SectionLabel>
            <ul className="space-y-2 text-xs text-cream-muted">
              <li className="flex items-start gap-2">
                <Icons.check className="text-success size-3.5 mt-0.5 shrink-0" />
                Изравни цена ако разликата e под 5 лв
              </li>
              <li className="flex items-start gap-2">
                <Icons.check className="text-success size-3.5 mt-0.5 shrink-0" />
                Алармирай Пламен ако сме извън топ 5
              </li>
              <li className="flex items-start gap-2">
                <Icons.check className="text-success size-3.5 mt-0.5 shrink-0" />
                Дръпни нагоре, ако сме единствени с продукт
              </li>
            </ul>
            <Button variant="ghost" size="sm" className="w-full">
              <Icons.cog /> Настрой правила
            </Button>
          </CardContent>
        </Card>
      </section>
    </>
  );
}
