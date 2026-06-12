import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { bg } from "date-fns/locale";
import { PageHeader, SectionLabel } from "@/components/ui/sectiontitle";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { StatTile } from "@/components/dashboard/stat-tile";
import { Table, THead, Tr, Th, TBody, Td } from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty";
import {
  getProducts,
  getProductDescriptionStatus,
  getProductsLastSync,
} from "@/lib/products";
import { getBlogInReviewCount, getPulsePriceMetrics } from "@/lib/pulse-metrics";
import { getSocialPosts } from "@/lib/social";
import { getExportLeads } from "@/lib/export";
import { getMailStats } from "@/lib/mail";
import { getPendingPushCount } from "@/lib/push";
import { getLatestDigest } from "@/lib/digest";
import { getAuthUser } from "@/lib/auth";

export default async function PulsePage() {
  const [
    productPage,
    priceMetrics,
    posts,
    leads,
    descStatus,
    mailStats,
    pendingPush,
    blogInReview,
    digest,
    lastSync,
    user,
  ] = await Promise.all([
    getProducts({ limit: 1 }),
    getPulsePriceMetrics(),
    getSocialPosts(4),
    getExportLeads(50),
    getProductDescriptionStatus(),
    getMailStats(),
    getPendingPushCount(),
    getBlogInReviewCount(),
    getLatestDigest(),
    getProductsLastSync(),
    getAuthUser(),
  ]);
  const totalProducts = productPage.total;
  const enriched = descStatus.with_description;
  const enrichedTotal = descStatus.total || totalProducts || 1;
  const pendingDesc = descStatus.without_description;
  const enrichedPct = Math.round((enriched / enrichedTotal) * 100);
  const activeLeads = leads.filter((l) => l.stage !== "won" && l.stage !== "lost").length;

  const metaName =
    typeof user?.user_metadata?.name === "string"
      ? user.user_metadata.name.trim()
      : "";
  const displayName = metaName || user?.email?.split("@")[0] || "";
  const greeting = displayName ? `Здравей, ${displayName}` : "Добре дошли";

  const lastSyncRelative = lastSync
    ? formatDistanceToNow(new Date(lastSync), { addSuffix: true, locale: bg })
    : null;
  const lastScrapeLabel = priceMetrics.lastScrapeDate
    ? new Date(priceMetrics.lastScrapeDate + "T00:00:00").toLocaleDateString(
        "bg-BG",
        { day: "numeric", month: "long", year: "numeric" },
      )
    : null;

  // The morning queue overview: every approval queue with its live count.
  const approvalQueues: Array<{
    href: string;
    label: string;
    sub?: string;
    count: number;
    badgeText: string;
    tone: "warning" | "oxblood" | "brass" | "danger";
  }> = [
    {
      href: "/catalog",
      label: "AI описания",
      count: pendingPush,
      badgeText: pendingPush.toLocaleString("bg-BG"),
      tone: "warning",
    },
    {
      href: "/competitors",
      label: "Ценови предложения",
      sub: "вижте Конкуренти",
      count: priceMetrics.undercutCount,
      badgeText: `${priceMetrics.undercutCount.toLocaleString("bg-BG")} под цената`,
      tone: "oxblood",
    },
    {
      href: "/blog",
      label: "Блог за преглед",
      count: blogInReview,
      badgeText: blogInReview.toLocaleString("bg-BG"),
      tone: "brass",
    },
    {
      href: "/mail",
      label: "Спешна поща",
      count: mailStats.urgent,
      badgeText: mailStats.urgent.toLocaleString("bg-BG"),
      tone: "danger",
    },
  ];

  return (
    <>
      <PageHeader
        eyebrow="Пулс"
        title={greeting}
        description="Това, което си струва вниманието ти днес: каталог, конкуренти и нови сделки."
      />

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile
          variant="primary"
          label="Активни продукти"
          value={totalProducts.toLocaleString("bg-BG")}
          hint={
            productPage.source === "supabase"
              ? lastSyncRelative
                ? `живи данни от магазина · обновено ${lastSyncRelative}`
                : "живи данни от магазина"
              : productPage.source === "snapshot"
                ? "от локално копие (не на живо)"
                : "няма данни"
          }
          icon={Icons.boxes}
          href="/catalog"
        />
        <StatTile
          label="Чакат качване"
          value={pendingPush.toLocaleString("bg-BG")}
          hint="AI описания, неизпратени към CloudCart"
          icon={Icons.packagePlus}
          accent="warning"
          href="/catalog"
        />
        <StatTile
          label="Под цената ни"
          value={String(priceMetrics.undercutCount)}
          hint={`от ${priceMetrics.tracked.toLocaleString("bg-BG")} наблюдавани продукта`}
          icon={Icons.radar}
          accent="oxblood"
          href="/competitors"
        />
        <StatTile
          label="Запитвания за износ"
          value={String(activeLeads)}
          hint="в активен разговор"
          icon={Icons.globe}
          accent="success"
          href="/export"
        />
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Конкурентна цена днес</CardTitle>
              <CardDescription>
                Петте най-големи ценови разлики спрямо конкурентите. Корекциите
                се преглеждат и одобряват в Конкуренти.
              </CardDescription>
              {lastScrapeLabel ? (
                <p className="mt-1 text-[11px] text-cream-faint">
                  Последна проверка: {lastScrapeLabel}
                </p>
              ) : null}
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/competitors">
                Виж всички <Icons.arrowUpRight />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="pt-0">
            {priceMetrics.top5.length === 0 ? (
              <EmptyState
                icon={Icons.radar}
                title="Все още няма конкурентни цени"
                description="След първата проверка на цените тук ще се появят петте най-големи разлики."
              />
            ) : (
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
                  {priceMetrics.top5.map((row) => (
                    <Tr key={row.productId}>
                      <Td>
                        <div className="font-medium text-cream">{row.productName}</div>
                        <div className="text-[11px] text-cream-faint">
                          {row.productSku ?? "—"}
                        </div>
                      </Td>
                      <Td className="tabular-nums">{row.ourPrice.toFixed(2)} €</Td>
                      <Td>
                        <div className="tabular-nums">{row.lowestPrice.toFixed(2)} €</div>
                        <div className="text-[11px] text-cream-faint">
                          {row.lowestShopName ?? "—"}
                        </div>
                      </Td>
                      <Td>
                        <Badge tone="danger">-{row.diff.toFixed(2)}</Badge>
                      </Td>
                      <Td className="text-right">
                        {/* The real approve flow lives on /competitors —
                            this is a pointer, not a fake action. */}
                        <Button size="sm" variant="secondary" asChild>
                          <Link href="/competitors">Прегледай</Link>
                        </Button>
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>За одобрение днес</CardTitle>
                <CardDescription>
                  Какво чака твоя преглед тази сутрин.
                </CardDescription>
              </div>
              <Icons.check className="text-brass size-5" />
            </CardHeader>
            <CardContent className="space-y-2 pt-0">
              {approvalQueues.map((q) => (
                <Link
                  key={q.href}
                  href={q.href}
                  className="flex items-center justify-between gap-3 rounded-md border border-line bg-surface-2/40 px-3 py-2.5 hover:bg-surface-2/80 transition-colors"
                >
                  <span className="min-w-0">
                    <span className="block text-sm text-cream">{q.label}</span>
                    {q.sub ? (
                      <span className="block text-[11px] text-cream-faint">
                        {q.sub}
                      </span>
                    ) : null}
                  </span>
                  {q.count > 0 ? (
                    <span className="flex shrink-0 items-center gap-1.5">
                      <Badge tone={q.tone}>{q.badgeText}</Badge>
                      <Icons.chevronRight
                        aria-hidden
                        className="size-3.5 text-cream-faint"
                      />
                    </span>
                  ) : (
                    <span className="flex shrink-0 items-center gap-1 text-[11px] text-cream-faint">
                      <Icons.check aria-hidden className="size-3.5 text-success" />
                      няма чакащи
                    </span>
                  )}
                </Link>
              ))}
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
              {posts.length === 0 ? (
                <EmptyState
                  icon={Icons.sparkles}
                  title="Няма насрочени публикации"
                  description="Генерирай съдържание от Видео студио — то ще се появи в календара тук."
                />
              ) : (
                posts.map((p) => {
                  const when =
                    p.scheduled_at
                      ? new Date(p.scheduled_at).toLocaleString("bg-BG", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })
                      : "чернова";
                  const title = (p.caption ?? "").slice(0, 110) || "(без описание)";
                  return (
                    <div
                      key={p.id}
                      className="flex items-start gap-3 rounded-md border border-line bg-surface-2/40 p-3 hover:bg-surface-2/80 transition-colors"
                    >
                      <div className="rounded-md bg-brass/10 border border-brass/30 p-2">
                        <Icons.sparkles className="size-3.5 text-brass" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 text-[11px] text-cream-faint">
                          <span>{when}</span>
                          <span>·</span>
                          <span className="uppercase tracking-wider">{p.channel}</span>
                        </div>
                        <p className="text-sm text-cream mt-0.5 line-clamp-2">{title}</p>
                      </div>
                      <Badge tone={p.status === "draft" ? "brass" : "success"}>
                        {p.status === "draft" ? "чернова" : p.status}
                      </Badge>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        </div>
      </section>

      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Каталог</CardTitle>
              <CardDescription>
                {pendingDesc > 0
                  ? `${pendingDesc.toLocaleString("bg-BG")} продукта чакат AI описание`
                  : "Всички продукти имат AI описание"}
              </CardDescription>
            </div>
            <Icons.boxes className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="h-2 rounded-full bg-surface-2 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-brass to-brass-glow"
                style={{ width: `${enrichedPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-cream-faint">
                {enriched.toLocaleString("bg-BG")} /{" "}
                {enrichedTotal.toLocaleString("bg-BG")} готови
              </span>
              <span className="text-brass">{enrichedPct}%</span>
            </div>
            <Button variant="secondary" size="sm" className="w-full" asChild>
              <Link href="/catalog">
                <Icons.wand /> Прегледай чакащите описания
              </Link>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Експорт сделки</CardTitle>
              <CardDescription>В отворен разговор: {activeLeads}</CardDescription>
            </div>
            <Icons.globe className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-3">
            <SectionLabel>Топ пазари</SectionLabel>
            {(() => {
              const counts = new Map<string, number>();
              for (const l of leads) {
                if (!l.market_id) continue;
                counts.set(l.market_id, (counts.get(l.market_id) ?? 0) + 1);
              }
              const top = [...counts.entries()]
                .sort((a, b) => b[1] - a[1])
                .slice(0, 4);
              return top.length === 0 ? (
                <p className="text-xs text-cream-faint">Все още няма лидове.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {top.map(([id, n]) => (
                    <li key={id} className="flex items-center justify-between">
                      <span className="text-cream">{id}</span>
                      <span className="text-cream-faint tabular-nums">{n} лида</span>
                    </li>
                  ))}
                </ul>
              );
            })()}
            <Button variant="secondary" size="sm" className="w-full" asChild>
              <Link href="/export">
                <Icons.send /> Отвори износ
              </Link>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Поща на Пламен</CardTitle>
              <CardDescription>Подредена от AI</CardDescription>
            </div>
            <Icons.inbox className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-md border border-line bg-ink-2 p-2">
                <div className="display text-xl text-cream">{mailStats.urgent}</div>
                <div className="text-[10px] uppercase tracking-wider text-cream-faint">
                  Спешни
                </div>
              </div>
              <div className="rounded-md border border-line bg-ink-2 p-2">
                <div className="display text-xl text-cream">
                  {mailStats.draftsReady}
                </div>
                <div className="text-[10px] uppercase tracking-wider text-cream-faint">
                  Чернови
                </div>
              </div>
              <div className="rounded-md border border-line bg-ink-2 p-2">
                <div className="display text-xl text-cream">{mailStats.total}</div>
                <div className="text-[10px] uppercase tracking-wider text-cream-faint">
                  Общо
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

      {digest ? (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Новини от бранша</CardTitle>
              <CardDescription>
                {new Date(digest.digest_date + "T00:00:00").toLocaleDateString("bg-BG", {
                  day: "numeric",
                  month: "long",
                })}{" "}
                · {digest.items.length} избрани материала
              </CardDescription>
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/digest">
                Целият дайджест <Icons.arrowUpRight />
              </Link>
            </Button>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-cream-muted leading-relaxed line-clamp-3">
              {digest.lead_md}
            </p>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}

