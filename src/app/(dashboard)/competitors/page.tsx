import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { SectionLabel } from "@/components/ui/sectiontitle";
import { Icons } from "@/components/ui/icons";
import { EmptyState } from "@/components/ui/empty";
import {
  getCompetitorShops,
  getCompetitorPriceData,
  getPriceOutliers,
  getPriceDismissals,
  dismissalKey,
} from "@/lib/competitors";
import { parseStage } from "@/lib/competitor-stage";
import { suggestPrice, DEFAULT_RULES } from "@/lib/price-rules";
import { isLivePushEnabled } from "@/lib/push";
import { PriceMonitor, type SuggestionRow } from "@/components/competitors/price-monitor";
import { PricePager } from "@/components/competitors/price-pager";
import { QuarantineStrip } from "@/components/competitors/quarantine-strip";
import { DismissedList } from "@/components/competitors/dismissed-list";

const PAGE_SIZE = 50;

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

export default async function CompetitorsPage({
  searchParams,
}: {
  // Next 16: searchParams is async — await before reading (per the App Router
  // docs in node_modules/next/dist/docs). Drives the numbered pager (?page=N).
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const sp = await searchParams;
  const pageParam = Array.isArray(sp.page) ? sp.page[0] : sp.page;
  const pageNum = Math.max(1, Number.parseInt(pageParam ?? "1", 10) || 1);
  const offset = (pageNum - 1) * PAGE_SIZE;
  // Active stage tab (?stage=). The server filters the whole set by it before
  // paginating, so each tab pages through only its own rows.
  const stageParam = Array.isArray(sp.stage) ? sp.stage[0] : sp.stage;
  const stage = parseStage(stageParam);

  // Dismissed pairs first ("Отхвърли", db/030) — the suggestion engine must
  // skip them. Defensive: returns an empty set while the migration is absent.
  const dismissals = await getPriceDismissals();
  const dismissedPairs = new Set(
    dismissals.map((d) => dismissalKey(d.productId, d.shopId)),
  );

  const [data, shops, outliers] = await Promise.all([
    getCompetitorPriceData({ limit: PAGE_SIZE, offset, stage, dismissedPairs }),
    getCompetitorShops(),
    getPriceOutliers(),
  ]);
  const { rows, total, undercut, even, aboveStrict, avgDiff, filteredTotal, anchorDate } =
    data;

  const shopsCount = shops.length;
  const stale = anchorDate != null && anchorDate < todaySofia();
  const liveEnabled = await isLivePushEnabled();

  // Eligible apply queue for THIS page: run the pricing rules over the loaded
  // rows; only rows with a CloudCart id AND a credible undercut produce a
  // suggestion (the PATCH needs the live variant). Built in the same order the
  // table shows (biggest drop first) so PriceModal's ←/→ walk it naturally.
  const suggestions: SuggestionRow[] = [];
  for (const r of rows) {
    if (r.cloudcartId == null) continue;
    if (r.ourPrice == null || r.credibleLowestPrice == null) continue;
    if (r.credibleLowestShopId == null) continue;
    // Skip products already on a storefront promotion: their selling price is
    // set by a catalog discount, not the variant price an "Приложи" would PATCH,
    // so a suggestion there would stack a second discount on top.
    if (r.ourDiscountActive) continue;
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
      lowestPrice: r.credibleLowestPrice,
      lowestShopId: r.credibleLowestShopId,
      lowestShopName: r.credibleLowestShopName ?? "—",
      lowestShopUrl: r.credibleLowestShopUrl,
      suggestedEur: s.suggestedEur,
    });
  }
  suggestions.sort((a, b) => {
    // Biggest absolute drop (our − suggested) first, matching the table order.
    const da = a.lowestPrice - a.suggestedEur;
    const db = b.lowestPrice - b.suggestedEur;
    return db - da;
  });

  const csvRows = rows.map((r) => ({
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
  }));

  const sub = anchorDate ? (
    <>
      <b className="font-semibold text-cream tabular-nums">
        {total.toLocaleString("bg-BG")}
      </b>{" "}
      продукта се следят ·{" "}
      <b className="font-semibold text-cream tabular-nums">
        {shopsCount.toLocaleString("bg-BG")}
      </b>{" "}
      магазина · последна проверка {formatScrapeDate(anchorDate)}
    </>
  ) : (
    <>
      <b className="font-semibold text-cream tabular-nums">
        {shopsCount.toLocaleString("bg-BG")}
      </b>{" "}
      магазина · все още няма проверка на цените
    </>
  );

  // Whole-set average gap for the ribbon's "Средна разлика" cell.
  const avgDiffLabel =
    avgDiff != null
      ? `${avgDiff >= 0 ? "+" : "−"}${Math.abs(avgDiff).toFixed(2)} €`
      : "—";

  return (
    <>
      <PriceMonitor
        eyebrow="Конкуренти"
        title="Ценови монитор"
        sub={sub}
        rows={rows}
        suggestions={suggestions}
        csvRows={csvRows}
        undercut={undercut}
        even={even}
        aboveStrict={aboveStrict}
        total={total}
        activeStage={stage}
        outliersCount={outliers.length}
        liveEnabled={liveEnabled}
      />

      {/* ── Freshness ribbon: single horizontal bar with a left gold accent ── */}
      {anchorDate ? (
        <div
          className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border border-line bg-surface-2 px-5 py-3.5 card-varnish"
          style={{ borderLeftWidth: 3, borderLeftColor: "var(--color-gold)" }}
        >
          <div className="flex items-center gap-2.5 text-[13px] text-cream-muted">
            <span
              aria-hidden
              className={`inline-block size-2 rounded-full ${stale ? "bg-warning" : "bg-success"}`}
            />
            <span>
              {stale ? (
                <>
                  <span className="font-semibold text-warning">
                    Днешното сканиране липсва
                  </span>{" "}
                  · последно {formatScrapeDate(anchorDate)}
                </>
              ) : (
                <>
                  <span className="font-semibold text-cream">Актуално</span> ·
                  проверено {formatScrapeDate(anchorDate)}
                </>
              )}{" "}
              · {shopsCount.toLocaleString("bg-BG")} магазина
            </span>
          </div>

          <dl className="ms-auto flex flex-wrap items-stretch divide-x divide-line">
            <RibbonCell k="Под нас" v={undercut.toLocaleString("bg-BG")} ox />
            <RibbonCell k="Наравно" v={even.toLocaleString("bg-BG")} />
            <RibbonCell k="Над нас" v={aboveStrict.toLocaleString("bg-BG")} />
            <RibbonCell k="Средна разлика" v={avgDiffLabel} />
          </dl>
        </div>
      ) : null}

      {/* ── Pager: REAL ?page navigation re-windowing the server query. Pages
          through the ACTIVE stage's rows (filteredTotal), preserving ?stage. ── */}
      <PricePager
        offset={offset}
        pageSize={PAGE_SIZE}
        total={filteredTotal}
        undercut={undercut}
        stage={stage}
      />

      {/* ── Quarantine "За проверка" ── */}
      <div id="quarantine">
        <QuarantineStrip rows={outliers} />
      </div>

      <DismissedList rows={dismissals} />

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
                Праг на марж · чака доставни цени от Microinvest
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

/** One divided numeric cell in the freshness ribbon. */
function RibbonCell({ k, v, ox }: { k: string; v: string; ox?: boolean }) {
  return (
    <div className="flex flex-col gap-1 px-4 first:ps-0 last:pe-0">
      <dt className="font-mono text-[9.5px] uppercase tracking-[0.13em] text-cream-faint">
        {k}
      </dt>
      <dd
        className={`text-[17px] font-semibold leading-none tabular-nums ${
          ox ? "text-oxblood-strong" : "text-cream"
        }`}
      >
        {v}
      </dd>
    </div>
  );
}
