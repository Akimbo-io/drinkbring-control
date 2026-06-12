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
import { EmptyState } from "@/components/ui/empty";
import { RefreshButton } from "@/components/ui/refresh-button";
import { DownloadCsvButton } from "@/components/competitors/csv-button";
import {
  getCompetitorShops,
  getCompetitorPriceData,
  getPriceOutliers,
  type PriceTrend,
} from "@/lib/competitors";
import { suggestPrice, DEFAULT_RULES } from "@/lib/price-rules";
import { isLivePushEnabled } from "@/lib/push";
import {
  PriceSuggestions,
  type SuggestionRow,
} from "@/components/competitors/price-suggestions";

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

/** Compact "7д ▲2.3%" cell line; em-dash when history is too short. */
function TrendLine({ label, trend }: { label: string; trend: PriceTrend }) {
  if (!trend) {
    return (
      <span
        className="inline-flex items-center gap-1 text-cream-faint"
        title="Няма достатъчно история за този период"
      >
        <span className="text-[10px] uppercase tracking-wider">{label}</span>—
      </span>
    );
  }
  const up = trend.delta > 0;
  const flat = Math.abs(trend.pct) < 0.05;
  const Icon = up ? Icons.trendUp : Icons.trendDown;
  return (
    <span
      className="inline-flex items-center gap-1 tabular-nums"
      title={`Най-ниската пазарна цена: ${trend.from.toFixed(2)} € → ${(
        trend.from + trend.delta
      ).toFixed(2)} €`}
    >
      <span className="text-[10px] uppercase tracking-wider text-cream-faint">
        {label}
      </span>
      {flat ? (
        <span className="text-cream-muted">0.0%</span>
      ) : (
        <>
          <Icon
            className={`size-3 ${up ? "text-success" : "text-oxblood-strong"}`}
          />
          <span className={up ? "text-success" : "text-oxblood-strong"}>
            {up ? "+" : ""}
            {trend.pct.toFixed(1)}%
          </span>
        </>
      )}
    </span>
  );
}

export default async function CompetitorsPage() {
  const [{ rows, total, undercut, above, anchorDate }, shops, outliers] =
    await Promise.all([
      getCompetitorPriceData({ limit: 50 }),
      getCompetitorShops(),
      getPriceOutliers(),
    ]);

  const shopsCount = shops.length;
  const stale = anchorDate != null && anchorDate < todaySofia();

  // Approval queue: run the pricing rules over the displayed rows; only rows
  // with a CloudCart id can be corrected (the PATCH needs the live variant).
  // Suggestions build on the credible lowest offer — an offer at ≤ half our
  // price (a 50ml mini, a wrong price) is quarantined to "За проверка" and
  // never drives a correction.
  const liveEnabled = isLivePushEnabled();
  const suggestions: SuggestionRow[] = [];
  for (const r of rows) {
    if (r.cloudcartId == null) continue;
    if (r.ourPrice == null || r.credibleLowestPrice == null) continue;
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
      ourPrice: r.ourPrice,
      lowestPrice: r.credibleLowestPrice,
      lowestShopName: r.credibleLowestShopName ?? "—",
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
        description="Онлайн магазини под едно око. Изненадите по цени се улавят в момента, в който се случват."
        actions={<RefreshButton />}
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
            <Table>
              <THead>
                <Tr>
                  <Th>Продукт</Th>
                  <Th className="text-right">Нашата</Th>
                  <Th className="text-right">Най-ниска</Th>
                  <Th>Магазин</Th>
                  <Th className="text-right">Пазар ср / макс</Th>
                  <Th className="text-right">Разлика</Th>
                  <Th>Тренд</Th>
                  <Th className="text-right">Позиция</Th>
                </Tr>
              </THead>
              <TBody>
                {rows.map((r) => {
                  const us = r.ourPrice ?? 0;
                  const lowest = r.lowestPrice ?? 0;
                  const diff = us - lowest;
                  const undercutMe =
                    r.ourPrice != null &&
                    r.lowestPrice != null &&
                    r.lowestPrice < r.ourPrice;
                  const conf = r.matchConfidence ?? 0;
                  const confTone =
                    conf >= 0.7 ? "success" : conf >= 0.55 ? "warning" : "neutral";
                  return (
                    <Tr key={`${r.productId}-${r.lowestShopId}`}>
                      <Td>
                        {r.productUrl ? (
                          <a
                            href={r.productUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-medium text-cream hover:text-brass underline-offset-2 hover:underline inline-flex items-center gap-1"
                            title="Отвори в drinkbring.com"
                          >
                            {r.productName}
                            <Icons.external className="size-3 opacity-60" />
                          </a>
                        ) : (
                          <div className="font-medium text-cream">
                            {r.productName}
                          </div>
                        )}
                        <div className="text-[11px] text-cream-faint mono-num">
                          {r.productSku ?? "—"}
                        </div>
                      </Td>
                      <Td className="text-right tabular-nums text-cream">
                        {us.toFixed(2)} €
                      </Td>
                      <Td className="text-right tabular-nums">
                        {r.lowestShopUrl ? (
                          <a
                            href={r.lowestShopUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hover:text-brass underline-offset-2 hover:underline inline-flex items-center gap-1"
                            title={`Отвори в ${r.lowestShopName ?? r.lowestShopId}`}
                          >
                            {lowest.toFixed(2)} €
                            <Icons.external className="size-3 opacity-60" />
                          </a>
                        ) : (
                          <>{lowest.toFixed(2)} €</>
                        )}
                      </Td>
                      <Td>
                        <div className="flex items-center gap-2">
                          <span className="text-cream-muted">
                            {r.lowestShopName ?? "—"}
                          </span>
                          {r.matchConfidence != null ? (
                            <Badge tone={confTone}>
                              {Math.round(conf * 100)}%
                            </Badge>
                          ) : null}
                        </div>
                      </Td>
                      <Td className="text-right tabular-nums text-cream-muted">
                        {r.marketAvg != null && r.marketMax != null ? (
                          <span
                            title={`Средна и най-висока цена сред ${r.totalShops - (r.ourPrice != null ? 1 : 0)} конкурентни оферти`}
                          >
                            {r.marketAvg.toFixed(2)}{" "}
                            <span className="text-cream-faint">
                              / {r.marketMax.toFixed(2)} €
                            </span>
                          </span>
                        ) : (
                          "—"
                        )}
                      </Td>
                      <Td className="text-right">
                        <Badge tone={undercutMe ? "danger" : "success"}>
                          {undercutMe ? "-" : "+"}
                          {Math.abs(diff).toFixed(2)} €
                        </Badge>
                      </Td>
                      <Td>
                        <div className="flex flex-col gap-0.5 text-xs">
                          <TrendLine label="7д" trend={r.trend7d} />
                          <TrendLine label="30д" trend={r.trend30d} />
                        </div>
                      </Td>
                      <Td className="text-right tabular-nums text-cream-muted">
                        {r.ourRank} / {r.totalShops}
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
          )}
          {total > rows.length ? (
            <p className="text-[11px] text-cream-faint mt-2">
              Показваме първите {rows.length} от {total} следени продукта —
              най-големите разлики са отгоре.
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
                      {o.productUrl ? (
                        <a
                          href={o.productUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-cream hover:text-brass transition-colors line-clamp-1"
                          title={o.productName}
                        >
                          {o.productName}
                        </a>
                      ) : (
                        <span className="text-cream line-clamp-1">{o.productName}</span>
                      )}
                    </Td>
                    <Td className="text-right tabular-nums">
                      {o.ourPrice.toFixed(2)} €
                    </Td>
                    <Td className="text-right tabular-nums">
                      {o.compUrl ? (
                        <a
                          href={o.compUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hover:text-brass transition-colors"
                          title={o.shopName}
                        >
                          {o.compPrice.toFixed(2)} €
                          <span className="text-[10px] text-cream-faint ml-1">
                            {o.shopName}
                          </span>
                        </a>
                      ) : (
                        <>
                          {o.compPrice.toFixed(2)} €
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
                      className={`size-2 rounded-full ${shop.active ? "bg-success" : "bg-cream-faint/40"}`}
                      aria-hidden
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
