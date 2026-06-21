import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { bg } from "date-fns/locale";
import { PageHeader } from "@/components/ui/sectiontitle";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { eur } from "@/lib/format";
import {
  getProducts,
  getProductDescriptionStatus,
  getProductsLastSync,
} from "@/lib/products";
import { getBlogInReviewCount, getPulsePriceMetrics } from "@/lib/pulse-metrics";
import { getSocialPosts } from "@/lib/social";
import { getPendingPushCount } from "@/lib/push";
import { getLatestDigest } from "@/lib/digest";
import { getAuthUser } from "@/lib/auth";

export default async function PulsePage() {
  const [
    productPage,
    priceMetrics,
    posts,
    descStatus,
    pendingPush,
    blogInReview,
    digest,
    lastSync,
    user,
  ] = await Promise.all([
    getProducts({ limit: 1 }),
    getPulsePriceMetrics(),
    getSocialPosts(4),
    getProductDescriptionStatus(),
    getPendingPushCount(),
    getBlogInReviewCount(),
    getLatestDigest(),
    getProductsLastSync(),
    getAuthUser(),
  ]);
  const totalProducts = productPage.total;
  const enriched = descStatus.with_description;
  const enrichedTotal = descStatus.total || totalProducts || 1;
  const enrichedPct = Math.round((enriched / enrichedTotal) * 100);

  const metaName =
    typeof user?.user_metadata?.name === "string"
      ? user.user_metadata.name.trim()
      : "";
  const displayName = metaName || user?.email?.split("@")[0] || "";
  const greeting = displayName ? `Здравей, ${displayName}` : "Здравей";

  const lastSyncRelative = lastSync
    ? formatDistanceToNow(new Date(lastSync), { addSuffix: true, locale: bg })
    : null;
  const lastScrapeLabel = priceMetrics.lastScrapeDate
    ? new Date(priceMetrics.lastScrapeDate + "T00:00:00").toLocaleDateString(
        "bg-BG",
        { day: "numeric", month: "long" },
      )
    : null;

  // ── How many queues genuinely need attention right now ──────────────────
  const socialPending = posts.filter(
    (p) => p.status === "draft" || p.status === "scheduled",
  ).length;
  const waitingCount =
    (priceMetrics.undercutCount > 0 ? 1 : 0) +
    (pendingPush > 0 ? 1 : 0) +
    (socialPending > 0 ? 1 : 0) +
    (blogInReview > 0 ? 1 : 0);
  const waitingWord =
    waitingCount === 1 ? "Едно нещо чака" : `${waitingCount} неща чакат`;
  const description =
    waitingCount > 0
      ? `${waitingWord} решението ти тази сутрин. Подредени по спешност, започни отгоре.`
      : "Нищо спешно тази сутрин. Магазинът е подреден.";

  const spot = priceMetrics.top5[0];

  // Secondary queue rows. The spotlight above carries the top priority.
  const queueRows = [
    {
      href: "/catalog",
      Icon: Icons.boxes,
      label: "AI описания на продукти",
      sub: "чернови, готови за одобрение и качване към CloudCart",
      count: pendingPush,
    },
    {
      href: "/social",
      Icon: Icons.sparkles,
      label: "Социални публикации",
      sub: "за преглед преди публикуване",
      count: socialPending,
    },
    {
      href: "/blog",
      Icon: Icons.pen,
      label: "Блог статии",
      sub: "SEO чернови, готови за публикуване",
      count: blogInReview,
    },
  ];

  return (
    <>
      <PageHeader eyebrow="Пулс" title={greeting} description={description} />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* ── Work column: the morning queue ─────────────────────────────── */}
        <section className="lg:col-span-2 space-y-4" aria-label="Чакат теб днес">
          <h2 className="display flex items-baseline gap-3 text-lg font-medium text-cream">
            Чакат теб днес
            <span className="text-xs font-normal tabular-nums text-cream-faint">
              {waitingCount} задачи
            </span>
          </h2>

          {/* Priority spotlight — the single most urgent thing */}
          {priceMetrics.undercutCount > 0 ? (
            <Card className="relative overflow-hidden border-oxblood/30">
              <span
                aria-hidden
                className="absolute inset-y-0 left-0 w-[3px] bg-oxblood"
              />
              <CardContent className="p-5 sm:p-6">
                <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-oxblood-strong">
                  <span className="inline-block size-1.5 rounded-full bg-oxblood" />
                  Най-спешно
                </div>
                <h3 className="display mt-2 text-xl font-medium text-cream">
                  Ценови предложения
                </h3>
                <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-cream-muted">
                  <span className="font-semibold text-cream tabular-nums">
                    {priceMetrics.undercutCount.toLocaleString("bg-BG")}
                  </span>{" "}
                  продукта се продават под цената на конкурент. Прегледай и одобри
                  корекциите една по една, нищо не тръгва без теб.
                </p>

                {spot ? (
                  <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line bg-surface-2/50 px-3.5 py-2.5">
                    <Badge tone="oxblood" className="tabular-nums">
                      -{spot.diff.toFixed(2)} €
                    </Badge>
                    <span className="text-sm font-medium text-cream">
                      {spot.productName}
                    </span>
                    <span className="text-xs text-cream-faint tabular-nums">
                      нашата {eur(spot.ourPrice)}
                      {spot.lowestShopName ? ` · ${spot.lowestShopName} ` : " · "}
                      {eur(spot.lowestPrice)}
                    </span>
                    {priceMetrics.undercutCount > 1 ? (
                      <span className="ml-auto text-xs text-cream-faint tabular-nums">
                        + още {(priceMetrics.undercutCount - 1).toLocaleString("bg-BG")}
                      </span>
                    ) : null}
                  </div>
                ) : null}

                <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
                  <Button asChild>
                    <Link href="/competitors">
                      Прегледай {priceMetrics.undercutCount.toLocaleString("bg-BG")}-те
                      <Icons.arrowUpRight />
                    </Link>
                  </Button>
                  <span className="text-[11px] text-cream-faint">
                    {lastScrapeLabel
                      ? `проверено ${lastScrapeLabel} · ${priceMetrics.tracked.toLocaleString("bg-BG")} наблюдавани`
                      : `${priceMetrics.tracked.toLocaleString("bg-BG")} наблюдавани продукта`}
                  </span>
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card className="border-success/30">
              <CardContent className="flex items-center gap-3 p-5">
                <span className="rounded-md border border-success/30 bg-success/10 p-2">
                  <Icons.check className="size-4 text-success" />
                </span>
                <div>
                  <h3 className="display text-base font-medium text-cream">
                    Цените са прегледани
                  </h3>
                  <p className="text-sm text-cream-faint">
                    Няма продукти под цената на конкурент тази сутрин.
                  </p>
                </div>
              </CardContent>
            </Card>
          )}

          {/* The rest of the queue */}
          <Card>
            <CardContent className="divide-y divide-line p-0">
              {queueRows.map((q) => (
                <Link
                  key={q.href}
                  href={q.href}
                  className="group flex items-center gap-3.5 px-4 py-3.5 transition-colors hover:bg-surface-2/60 sm:px-5"
                >
                  <span className="rounded-md border border-line bg-surface-2/60 p-2 text-cream-faint transition-colors group-hover:text-brass">
                    <q.Icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-cream">
                      {q.label}
                    </span>
                    <span className="block truncate text-[11px] text-cream-faint">
                      {q.sub}
                    </span>
                  </span>
                  {q.count > 0 ? (
                    <Badge tone="warning" className="tabular-nums">
                      {q.count.toLocaleString("bg-BG")}
                    </Badge>
                  ) : (
                    <span className="flex items-center gap-1 text-[11px] text-cream-faint">
                      <Icons.check className="size-3.5 text-success" /> готово
                    </span>
                  )}
                  <Icons.chevronRight
                    aria-hidden
                    className="size-4 text-cream-faint/70"
                  />
                </Link>
              ))}
              <Link
                href="/studio"
                className="group flex items-center gap-3.5 px-4 py-3.5 transition-colors hover:bg-surface-2/60 sm:px-5"
              >
                <span className="rounded-md border border-line bg-surface-2/60 p-2 text-cream-faint transition-colors group-hover:text-brass">
                  <Icons.wand className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-cream">
                    Видео студио
                  </span>
                  <span className="block truncate text-[11px] text-cream-faint">
                    създай видео за Reels и TikTok
                  </span>
                </span>
                <span className="text-[10px] uppercase tracking-wider text-brass">
                  ново
                </span>
                <Icons.chevronRight aria-hidden className="size-4 text-cream-faint/70" />
              </Link>
            </CardContent>
          </Card>
        </section>

        {/* ── Companion rail: quiet store state. Carries its own heading so the
             two cards line up with the spotlight + queue in the work column. ─ */}
        <aside className="space-y-4" aria-label="Накратко за магазина">
          <h2 className="display flex items-baseline gap-3 text-lg font-medium text-cream">
            Накратко
            <span className="text-xs font-normal text-cream-faint">на живо</span>
          </h2>

          <Card>
            <CardHeader className="pb-3">
              <div>
                <CardTitle className="text-base">Състояние на магазина</CardTitle>
                <CardDescription>
                  {productPage.source === "supabase"
                    ? lastSyncRelative
                      ? `данни на живо · обновено ${lastSyncRelative}`
                      : "данни на живо от магазина"
                    : productPage.source === "snapshot"
                      ? "от локално копие (не на живо)"
                      : "няма данни"}
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="pt-0">
              <dl className="divide-y divide-line">
                <div className="flex items-baseline justify-between py-2.5">
                  <dt className="text-sm text-cream-muted">Активни продукти</dt>
                  <dd className="display text-lg font-medium tabular-nums text-cream">
                    {totalProducts.toLocaleString("bg-BG")}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-2.5">
                  <dt className="text-sm text-cream-muted">С AI описание</dt>
                  <dd className="display text-lg font-medium tabular-nums text-cream">
                    {enrichedPct}%
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-2.5">
                  <dt className="text-sm text-cream-muted">Под цената ни</dt>
                  <dd className="display text-lg font-medium tabular-nums text-oxblood-strong">
                    {priceMetrics.undercutCount.toLocaleString("bg-BG")}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-2.5">
                  <dt className="text-sm text-cream-muted">Наблюдавани цени</dt>
                  <dd className="display text-lg font-medium tabular-nums text-cream">
                    {priceMetrics.tracked.toLocaleString("bg-BG")}
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <div>
                <CardTitle className="text-base">Днес дотук</CardTitle>
              </div>
              <Button variant="ghost" size="sm" asChild>
                <Link href="/log">
                  Дневник <Icons.arrowUpRight />
                </Link>
              </Button>
            </CardHeader>
            <CardContent className="space-y-3 pt-0 text-sm">
              <div className="flex items-start gap-2.5">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-brass" />
                <span className="text-cream-muted">
                  Синхронизация с CloudCart
                  <span className="block text-[11px] text-cream-faint">
                    {lastSyncRelative ?? "няма данни"}
                  </span>
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-oxblood" />
                <span className="text-cream-muted">
                  Проверка на конкурентни цени
                  <span className="block text-[11px] text-cream-faint">
                    {lastScrapeLabel
                      ? `${lastScrapeLabel} · ${priceMetrics.tracked.toLocaleString("bg-BG")} продукта`
                      : "няма данни"}
                  </span>
                </span>
              </div>
            </CardContent>
          </Card>
        </aside>
      </div>

      {/* ── Branch news digest ───────────────────────────────────────────── */}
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
            <p className="line-clamp-3 text-sm leading-relaxed text-cream-muted">
              {digest.lead_md}
            </p>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
