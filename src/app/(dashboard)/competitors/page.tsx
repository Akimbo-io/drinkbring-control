import { PageHeader, SectionLabel } from "@/components/ui/sectiontitle";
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
import { Table, THead, Tr, Th, TBody, Td } from "@/components/ui/table";
import { eur } from "@/lib/format";
import { EmptyState } from "@/components/ui/empty";
import { RefreshPricesButton } from "@/components/competitors/refresh-prices-button";
import { DownloadCsvButton } from "@/components/competitors/csv-button";
import {
  getCompetitorShops,
  getCompetitorPriceData,
  getPriceOutliers,
  getPriceDismissals,
  dismissalKey,
} from "@/lib/competitors";
import { suggestPrice, DEFAULT_RULES } from "@/lib/price-rules";
import { isLivePushEnabled } from "@/lib/push";
import {
  PriceSuggestions,
  type SuggestionRow,
} from "@/components/competitors/price-suggestions";
import { PriceTable } from "@/components/competitors/price-table";
import { DismissedList } from "@/components/competitors/dismissed-list";

/** "12 юни 2026" from a YYYY-MM-DD scrape date. */
function formatScrapeDate(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString("bg-BG", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** Today as YYYY-MM-DD in shop time (Europe/Sofia) — same idiom as news-digest. */
function todaySofia(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Sofia" });
}

export default async function CompetitorsPage() {
  // Dismissed pairs first ("Отхвърли", db/030) — the suggestion engine must
  // skip them. Defensive: returns an empty set while the migration is absent.
  const dismissals = await getPriceDismissals();
  const dismissedPairs = new Set(
    dismissals.map((d) => dismissalKey(d.productId, d.shopId)),
  );

  const [{ rows, total, undercut, above, anchorDate }, shops, outliers] =
    await Promise.all([
      getCompetitorPriceData({ limit: 50, dismissedPairs }),
      getCompetitorShops(),
      getPriceOutliers(),
    ]);

  const shopsCount = shops.length;
  const stale = anchorDate != null && anchorDate < todaySofia();

  // Approval queue: run the pricing rules over the displayed rows; only rows
  // with a CloudCart id can be corrected (the PATCH needs the live variant).
  // Suggestions build on the credible lowest offer — an offer at ≤ half our
  // price (a 50ml mini, a wrong price) is quarantined to "За проверка", a
  // dismissed pair is skipped (the next credible competitor takes over), and
  // neither ever drives a correction.
  const liveEnabled = isLivePushEnabled();
  const suggestions: SuggestionRow[] = [];
  for (const r of rows) {
    if (r.cloudcartId == null) continue;
    if (r.ourPrice == null || r.credibleLowestPrice == null) continue;
    if (r.credibleLowestShopId == null) continue;
    const s = suggestPrice({
      ourPrice: r.ourPrice,
      lowestPrice: r.credibleLowestPrice,
      matchConfidence: r.credibleLowestConfidence,
    });
    if (!s) continue;
    suggestions.push({
      productId: r.productId,
      cloudcartId: r.cloudcartId,
      productName: r.productName,
      productUrl: r.productUrl,
      ourPrice: r.ourPrice,
      lowestPrice: r.credibleLowestPrice,
      lowestShopId: r.credibleLowestShopId,
      lowestShopName: r.credibleLowestShopName ?? "—",
      lowestShopUrl: r.credibleLowestShopUrl,
      matchConfidence: r.credibleLowestConfidence,
      suggestedEur: s.suggestedEur,
      deltaEur: s.deltaEur,
      dropPct: s.dropPct,
      capped: s.capped,
      reason: s.reason,
    });
  }
  suggestions.sort((a, b) => b.dropPct - a.dropPct);

  return (
    <>
      <PageHeader
        eyebrow="Конкуренти"
        title="Ценова разузнаваща мрежа"
        description="Онлайн магазините под един поглед. Изненадите в цените се улавят в момента, в който се случват."
        actions={<RefreshPricesButton />}
      />

      {anchorDate ? (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-cream-faint -mt-2">
          <span className="size-1.5 rounded-full bg-brass/70" aria-hidden />
          <span>
            Последна проверка:{" "}
            <span className="text-cream-muted">
              {formatScrapeDate(anchorDate)}
            </span>
          </span>
          <span>· {shopsCount} магазина</span>
          {stale ? (
            <Badge tone="warning" className="normal-case tracking-normal">
              Днешното сканиране липсва. Данните са от{" "}
              {formatScrapeDate(anchorDate)}.
            </Badge>
          ) : null}
        </div>
      ) : null}

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3 lg:gap-4">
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
          value={String(total)}
          hint="след първото сканиране"
          icon={Icons.radar}
          accent="brass"
        />
        <StatTile
          label="Източници"
          value={String(shopsCount)}
          hint="онлайн магазини"
          icon={Icons.globe}
        />
      </section>

      <PriceSuggestions rows={suggestions} liveEnabled={liveEnabled} />

      <DismissedList rows={dismissals} />

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Цени днес</CardTitle>
            <CardDescription>
              Сравнение по продукт спрямо най-ниската цена в мрежата.
            </CardDescription>
          </div>
          <DownloadCsvButton
            rows={rows.map((r) => ({
              productName: r.productName,
              productSku: r.productSku,
              ourPrice: r.ourPrice,
              lowestPrice: r.lowestPrice,
              lowestShopName: r.lowestShopName,
              marketAvg: r.marketAvg,
              marketMax: r.marketMax,
              ourRank: r.ourRank,
              totalShops: r.totalShops,
              matchConfidence: r.matchConfidence,
            }))}
          />
        </CardHeader>
        <CardContent className="pt-0">
          {rows.length === 0 ? (
            <EmptyState
              icon={Icons.radar}
              title="Все още няма данни за конкурентни цени"
              description="Добави магазини за следене от Настройки и пусни проверка на цените."
            />
          ) : (
            <PriceTable rows={rows} />
          )}
          {total > rows.length ? (
            <p className="text-[11px] text-cream-faint mt-2">
              Показваме първите {rows.length} от {total} следени продукта —
              най-големите разлики са отгоре. Сортирането пренарежда само
              заредените редове.
            </p>
          ) : null}
        </CardContent>
      </Card>

      {outliers.length > 0 ? (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>За проверка</CardTitle>
              <CardDescription>
                {outliers.length} сравнения с разлика над 2× — грешна цена,
                различен обем или (рядко) грешно съвпадение. Провери и поправи
                при източника.
              </CardDescription>
            </div>
            <Icons.flag className="text-warning size-5" />
          </CardHeader>
          <CardContent className="pt-0">
            <Table>
              <THead>
                <Tr>
                  <Th>Продукт</Th>
                  <Th className="text-right">Наша</Th>
                  <Th className="text-right">Конкурент</Th>
                  <Th className="text-right">Разлика</Th>
                  <Th className="text-right">Сигурност</Th>
                  <Th>Вероятна причина</Th>
                </Tr>
              </THead>
              <TBody>
                {outliers.slice(0, 15).map((o) => (
                  <Tr key={`${o.productId}-${o.shopName}`}>
                    <Td className="max-w-[22rem]">
                      <span className="text-cream line-clamp-1">{o.productName}</span>
                    </Td>
                    <Td className="text-right tabular-nums">
                      {o.productUrl ? (
                        <a
                          href={o.productUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Отвори ${o.productName} в drinkbring.com`}
                          title="Отвори в drinkbring.com"
                          className="text-cream hover:text-brass underline-offset-2 hover:underline inline-flex items-center justify-end gap-1"
                        >
                          {eur(o.ourPrice)}
                          <Icons.external
                            className="size-3 opacity-60 shrink-0"
                            aria-hidden
                          />
                        </a>
                      ) : (
                        <>{eur(o.ourPrice)}</>
                      )}
                    </Td>
                    <Td className="text-right tabular-nums">
                      {o.compUrl ? (
                        <a
                          href={o.compUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Отвори офертата в ${o.shopName}`}
                          title={`Отвори в ${o.shopName}`}
                          className="hover:text-brass underline-offset-2 hover:underline inline-flex items-center gap-1"
                        >
                          {eur(o.compPrice)}
                          <span className="text-[10px] text-cream-faint">
                            {o.shopName}
                          </span>
                          <Icons.external
                            className="size-3 opacity-60 shrink-0"
                            aria-hidden
                          />
                        </a>
                      ) : (
                        <>
                          {eur(o.compPrice)}
                          <span className="text-[10px] text-cream-faint ml-1">
                            {o.shopName}
                          </span>
                        </>
                      )}
                    </Td>
                    <Td className="text-right tabular-nums">
                      <Badge tone={o.ratio >= 2 ? "warning" : "oxblood"}>
                        ×{o.ratio >= 1 ? o.ratio.toFixed(1) : o.ratio.toFixed(2)}
                      </Badge>
                    </Td>
                    <Td className="text-right tabular-nums text-cream-muted">
                      {o.matchConfidence != null
                        ? `${Math.round(o.matchConfidence * 100)}%`
                        : "—"}
                    </Td>
                    <Td className="text-xs text-cream-faint max-w-[18rem]">
                      {o.hint}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
            {outliers.length > 15 ? (
              <p className="text-[11px] text-cream-faint mt-2">
                … и още {outliers.length - 15} (най-крайните са отгоре)
              </p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Следени магазини</CardTitle>
              <CardDescription>
                Проверяваме цените всяка нощ и пазим 90 дни история.
              </CardDescription>
            </div>
            <Icons.workflow className="text-brass size-5" />
          </CardHeader>
          <CardContent>
            {shops.length === 0 ? (
              <EmptyState
                icon={Icons.globe}
                title="Няма добавени магазини"
                description="Добави магазини за следене от Настройки и пусни проверка на цените."
              />
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {shops.map((shop) => (
                  <div
                    key={shop.id}
                    className="flex items-center gap-2 rounded-md border border-line bg-surface/40 px-3 py-2"
                  >
                    <span
                      className={`size-2 rounded-full shrink-0 ${shop.scraped ? "bg-success" : "bg-oxblood/60"}`}
                      title={shop.scraped ? "Сканиран при последното обхождане" : "Без данни от последното обхождане"}
                      aria-label={shop.scraped ? "активен" : "неактивен"}
                    />
                    <div className="min-w-0">
                      <div className="text-sm text-cream truncate">{shop.name}</div>
                      <div className="text-[11px] text-cream-faint truncate mono-num">
                        {shop.domain}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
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
                Изравни най-ниската цена, закръглена до .99
              </li>
              <li className="flex items-start gap-2">
                <Icons.check className="text-success size-3.5 mt-0.5 shrink-0" />
                Само съвпадения със сигурност ≥{" "}
                {Math.round(DEFAULT_RULES.minConfidence * 100)}%
              </li>
              <li className="flex items-start gap-2">
                <Icons.check className="text-success size-3.5 mt-0.5 shrink-0" />
                Защита: никога под −{DEFAULT_RULES.maxDropPct}% от текущата цена
              </li>
              <li className="flex items-start gap-2">
                <Icons.clock className="text-cream-faint size-3.5 mt-0.5 shrink-0" />
                Праг на марж — чака доставни цени от Microinvest
              </li>
            </ul>
            <p className="text-[11px] text-cream-faint">
              Всяка корекция минава през ръчно одобрение и се записва в одитния
              дневник.
            </p>
          </CardContent>
        </Card>
      </section>
    </>
  );
}
