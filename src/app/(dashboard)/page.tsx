import Link from "next/link";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { eur } from "@/lib/format";
import { getProducts, getProductDescriptionStatus } from "@/lib/products";
import { getBlogPendingCount, getPulsePriceMetrics } from "@/lib/pulse-metrics";
import { getSocialPosts } from "@/lib/social";
import { getPendingPushCount } from "@/lib/push";
import { getAuthUser } from "@/lib/auth";

export default async function PulsePage() {
  const [productPage, priceMetrics, posts, descStatus, pendingPush, blogPending, user] =
    await Promise.all([
      getProducts({ limit: 1 }),
      getPulsePriceMetrics(),
      getSocialPosts(4),
      getProductDescriptionStatus(),
      getPendingPushCount(),
      getBlogPendingCount(),
      getAuthUser(),
    ]);

  const totalProducts = productPage.total;
  const enriched = descStatus.with_description;
  const enrichedTotal = descStatus.total || totalProducts || 1;
  const enrichedPct = Math.round((enriched / enrichedTotal) * 100);
  const undercut = priceMetrics.undercutCount;
  const tracked = priceMetrics.tracked;

  const metaName =
    typeof user?.user_metadata?.name === "string"
      ? user.user_metadata.name.trim()
      : "";
  const displayName = metaName || user?.email?.split("@")[0] || "";
  const greeting = displayName ? `Здравей, ${displayName}` : "Здравей";

  // Localised "вторник, 27 юни" eyebrow date, computed at request time.
  const dateLabel = new Date().toLocaleDateString("bg-BG", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const lastScrapeLabel = priceMetrics.lastScrapeDate
    ? new Date(priceMetrics.lastScrapeDate + "T00:00:00").toLocaleDateString(
        "bg-BG",
        { day: "numeric", month: "long" },
      )
    : null;

  // Queues that still need a human, in priority order. The price spotlight is
  // the hero above; these three are the calm "след това" list.
  const socialPending = posts.filter(
    (p) => p.status === "draft" || p.status === "scheduled",
  ).length;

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
      count: blogPending,
    },
  ];

  const waitingCount =
    (undercut > 0 ? 1 : 0) + queueRows.filter((q) => q.count > 0).length;
  const description =
    waitingCount > 0
      ? "Започни с едно нещо. Останалите чакат отдолу, спокойно."
      : "Нищо спешно тази сутрин. Магазинът е подреден.";

  // Metric strip — a quick four-number pulse of the store.
  const metrics = [
    { v: totalProducts.toLocaleString("bg-BG"), l: "продукти" },
    { v: `${enrichedPct}%`, l: "с AI текст" },
    { v: undercut.toLocaleString("bg-BG"), l: "под цена", accent: true },
    { v: tracked.toLocaleString("bg-BG"), l: "наблюдавани" },
  ];

  const spot = priceMetrics.top5[0];
  const spotPct =
    spot && spot.ourPrice > 0
      ? Math.round((spot.diff / spot.ourPrice) * 100)
      : 0;
  const meterFill =
    tracked > 0 ? Math.min(100, Math.max(6, Math.round((undercut / tracked) * 100))) : 6;

  return (
    <div className="mx-auto max-w-[840px]">
      {/* ── Greeting ─────────────────────────────────────────────────────── */}
      <header className="text-center">
        <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.18em] text-brass">
          Пулс · {dateLabel}
        </p>
        <h1 className="display mt-3 text-[32px] sm:text-[38px] font-bold leading-none text-cream">
          {greeting}
        </h1>
        <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-cream-muted">
          {description}
        </p>
      </header>

      {/* ── Metric strip ─────────────────────────────────────────────────── */}
      <div className="my-7 grid grid-cols-2 overflow-hidden rounded-xl border border-line bg-surface sm:grid-cols-4">
        {metrics.map((m, i) => (
          <div
            key={m.l}
            className={cn(
              "px-4 py-3.5 text-center",
              "border-line/70",
              i % 2 === 0 ? "border-r" : "",
              i < 2 ? "border-b sm:border-b-0" : "",
              "sm:border-r sm:last:border-r-0",
            )}
          >
            <div
              className={cn(
                "display text-[20px] font-bold tabular-nums",
                m.accent ? "text-brass" : "text-cream",
              )}
            >
              {m.v}
            </div>
            <div className="mt-1 font-mono text-[9px] font-semibold uppercase tracking-[0.1em] text-cream-faint">
              {m.l}
            </div>
          </div>
        ))}
      </div>

      {/* ── Priority "instrument" hero ───────────────────────────────────── */}
      {undercut > 0 ? (
        <article className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_1px_2px_rgba(20,24,30,0.04),0_24px_50px_-38px_rgba(20,24,30,0.5)]">
          <div className="flex items-center gap-2.5 bg-cream px-4 py-2 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-white/90">
            <span className="size-1.5 rounded-full bg-brass-glow motion-safe:animate-pulse" />
            Сега · най-важното
          </div>
          <div className="p-5 sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-5">
              <div>
                <h2 className="display text-[20px] sm:text-[22px] font-bold leading-tight text-cream">
                  {undercut.toLocaleString("bg-BG")} продукта под конкурент
                </h2>
                <p className="mt-2 max-w-sm text-[13.5px] leading-relaxed text-cream-muted">
                  Това е работата с най-голям ефект днес. Одобряваш една по една,
                  нищо не тръгва без теб.
                </p>
              </div>
              <div className="shrink-0 sm:text-right">
                <div className="display text-[40px] sm:text-[46px] font-bold leading-none text-brass tabular-nums">
                  {undercut.toLocaleString("bg-BG")}
                </div>
                <div className="mt-1.5 font-mono text-[9.5px] font-semibold uppercase tracking-[0.1em] text-cream-faint">
                  за преглед
                </div>
                <div className="mt-2 h-1.5 w-24 overflow-hidden rounded bg-surface-2 sm:w-28">
                  <span
                    className="block h-full rounded bg-gradient-to-r from-brass to-brass-strong"
                    style={{ width: `${meterFill}%` }}
                  />
                </div>
              </div>
            </div>

            {spot ? (
              <div className="mt-4 overflow-hidden rounded-lg border border-line">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 bg-ink px-3.5 py-3 text-[13px]">
                  <span className="min-w-0 max-w-full break-words font-semibold text-cream">{spot.productName}</span>
                  <span className="font-mono text-xs font-semibold text-cream tabular-nums">
                    {eur(spot.ourPrice)}
                  </span>
                  <span className="font-mono text-xs text-oxblood tabular-nums">
                    {eur(spot.lowestPrice)}
                    {spot.lowestShopName ? ` · ${spot.lowestShopName}` : ""}
                  </span>
                  {spotPct > 0 ? (
                    <span className="ml-auto rounded bg-oxblood px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-white tabular-nums">
                      −{spotPct}%
                    </span>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button asChild>
                <Link href="/competitors?stage=undercut">
                  Започни прегледа
                  <Icons.arrowUpRight />
                </Link>
              </Button>
              <span className="font-mono text-[10.5px] text-cream-faint">
                {lastScrapeLabel ? `проверено ${lastScrapeLabel} · ` : ""}
                {tracked.toLocaleString("bg-BG")} наблюдавани
              </span>
            </div>
          </div>
        </article>
      ) : (
        <article className="flex items-center gap-3.5 rounded-2xl border border-success/30 bg-surface p-5 sm:p-6">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-success/30 bg-success/10 text-success">
            <Icons.check className="size-5" />
          </span>
          <div>
            <h2 className="display text-lg font-bold text-cream">Цените са прегледани</h2>
            <p className="text-sm text-cream-faint">
              Няма продукти под цената на конкурент тази сутрин.
            </p>
          </div>
        </article>
      )}

      {/* ── "След това" — the calm secondary queue ───────────────────────── */}
      <section className="mt-8" aria-label="След това">
        <div className="mb-3 flex items-center justify-between px-0.5">
          <h2 className="display text-base font-bold text-cream">След това</h2>
          <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-cream-faint">
            {queueRows.length} задачи
          </span>
        </div>
        <div className="space-y-2">
          {queueRows.map((q) => (
            <Link
              key={q.href}
              href={q.href}
              className={cn(
                "flex items-center gap-3.5 rounded-xl border border-line bg-surface px-4 py-3",
                "transition-all hover:border-brass/40 hover:shadow-[0_8px_20px_-16px_var(--color-brass)]",
              )}
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-brass/25 bg-brass/10 text-brass">
                <q.Icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-cream">
                  {q.label}
                </span>
                <span className="block truncate text-xs text-cream-faint">
                  {q.sub}
                </span>
              </span>
              {q.count > 0 ? (
                <span className="rounded-md bg-brass/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-brass tabular-nums">
                  {q.count.toLocaleString("bg-BG")}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-md bg-success/10 px-2 py-0.5 text-[11px] font-medium text-success">
                  <Icons.check className="size-3.5" /> готово
                </span>
              )}
              <Icons.chevronRight aria-hidden className="size-4 text-cream-faint/70" />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
