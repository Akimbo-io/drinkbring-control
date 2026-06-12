import Link from "next/link";
import { PageHeader, SectionLabel } from "@/components/ui/sectiontitle";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { StatTile } from "@/components/dashboard/stat-tile";
import { Table, THead, Tr, Th, TBody, Td } from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty";
import { getProducts, getProductDescriptionStatus } from "@/lib/products";
import { getCompetitorPriceRows } from "@/lib/competitors";
import { getSocialPosts } from "@/lib/social";
import { getExportLeads } from "@/lib/export";
import { getMailStats } from "@/lib/mail";
import { getPendingPushCount } from "@/lib/push";
import { getLatestDigest } from "@/lib/digest";

export default async function PulsePage() {
  const [productPage, priceRows, posts, leads, descStatus, mailStats, pendingPush, digest] =
    await Promise.all([
      getProducts({ limit: 1 }),
      getCompetitorPriceRows({ limit: 5 }),
      getSocialPosts(4),
      getExportLeads(50),
      getProductDescriptionStatus(),
      getMailStats(),
      getPendingPushCount(),
      getLatestDigest(),
    ]);
  const totalProducts = productPage.total;
  const enriched = descStatus.with_description;
  const enrichedTotal = descStatus.total || totalProducts || 1;
  const pendingDesc = descStatus.without_description;
  const enrichedPct = Math.round((enriched / enrichedTotal) * 100);
  const undercut = priceRows.filter(
    (r) =>
      r.ourPrice != null &&
      r.lowestPrice != null &&
      r.lowestPrice < r.ourPrice,
  ).length;
  const activeLeads = leads.filter((l) => l.stage !== "won" && l.stage !== "lost").length;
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
          value={totalProducts.toLocaleString("bg-BG")}
          hint={
            productPage.source === "supabase"
              ? "от Supabase"
              : productPage.source === "snapshot"
                ? "от локален snapshot"
                : "няма данни"
          }
          icon={Icons.boxes}
        />
        <StatTile
          label="Чакат качване"
          value={pendingPush.toLocaleString("bg-BG")}
          hint="AI описания, неизпратени към CloudCart"
          icon={Icons.packagePlus}
          accent="warning"
        />
        <StatTile
          label="Под цената ни"
          value={String(undercut)}
          hint="конкуренти ни бият днес"
          icon={Icons.radar}
          accent="oxblood"
        />
        <StatTile
          label="Експорт лидове"
          value={String(activeLeads)}
          hint="отворен пайплайн"
          icon={Icons.globe}
          accent="success"
        />
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Конкурентна цена днес</CardTitle>
              <CardDescription>
                Top 5 продукти, които струват внимание. Натисни „Изравни“ за моментална
                корекция, или „Дръпни“ за стратегическо надценяване.
              </CardDescription>
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/competitors">
                Виж всички <Icons.arrowUpRight />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="pt-0">
            {priceRows.length === 0 ? (
              <EmptyState
                icon={Icons.radar}
                title="Все още няма конкурентни цени"
                description="След първия scrape тук ще се появят Top 5 продукти, които струват внимание."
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
                  {priceRows.slice(0, 5).map((row) => {
                    const us = row.ourPrice ?? 0;
                    const lowest = row.lowestPrice ?? 0;
                    const diff = us - lowest;
                    const undercutMe = diff > 0;
                    return (
                      <Tr key={row.productId}>
                        <Td>
                          <div className="font-medium text-cream">{row.productName}</div>
                          <div className="text-[11px] text-cream-faint">
                            {row.productSku ?? "—"}
                          </div>
                        </Td>
                        <Td className="tabular-nums">{us.toFixed(2)} лв</Td>
                        <Td>
                          <div className="tabular-nums">{lowest.toFixed(2)} лв</div>
                          <div className="text-[11px] text-cream-faint">
                            {row.lowestShopName ?? "—"}
                          </div>
                        </Td>
                        <Td>
                          <Badge tone={undercutMe ? "danger" : "success"}>
                            {undercutMe ? "-" : "+"}
                            {Math.abs(diff).toFixed(2)}
                          </Badge>
                        </Td>
                        <Td className="text-right">
                          <Button size="sm" variant="secondary">
                            Изравни
                          </Button>
                        </Td>
                      </Tr>
                    );
                  })}
                </TBody>
              </Table>
            )}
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
                <Icons.wand /> Стартирай AI обогатяване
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

