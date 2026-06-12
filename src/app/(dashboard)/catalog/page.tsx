import Link from "next/link";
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
import { EmptyState } from "@/components/ui/empty";
import {
  getProductFacets,
  getProductDescriptionStatus,
  getProducts,
  getProductsLastSync,
  type Availability,
  type DrinkbringProduct,
} from "@/lib/products";
import { EnrichButton } from "@/components/catalog/enrich-button";
import { EnrichAllButton } from "@/components/catalog/enrich-all-button";
import { PushPanel } from "@/components/catalog/push-panel";
import { PipelineStrip } from "@/components/catalog/pipeline-strip";
import {
  getPendingPushes,
  getPendingPushCount,
  getPendingApprovedCount,
  getPushCounts,
  isLivePushEnabled,
} from "@/lib/push";

function relativeTime(iso: string | null): string {
  if (!iso) return "никога не е синхронизиран";
  const diffMs = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diffMs / 60000);
  if (m < 1) return "току-що";
  if (m < 60) return `преди ${m} мин`;
  const h = Math.floor(m / 60);
  if (h < 24) return `преди ${h} ч`;
  return `преди ${Math.floor(h / 24)} д`;
}

type BadgeTone = "neutral" | "success" | "brass" | "warning" | "danger" | "info";

const availabilityMeta: Record<string, { tone: BadgeTone; label: string }> = {
  InStock: { tone: "success", label: "На склад" },
  OutOfStock: { tone: "danger", label: "Изчерпан" },
  PreOrder: { tone: "brass", label: "Предварителна поръчка" },
  Discontinued: { tone: "neutral", label: "Спрян" },
};

const PAGE_SIZE = 50;

function formatPrice(p: DrinkbringProduct) {
  if (p.price == null) return "—";
  const currency = p.currency === "EUR" ? "€" : (p.currency ?? "");
  return `${p.price.toFixed(2)} ${currency}`.trim();
}

export default async function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string;
    category?: string;
    availability?: string;
    q?: string;
  }>;
}) {
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page ?? "1"));
  const offset = (page - 1) * PAGE_SIZE;

  const [
    { rows, total, source },
    facets,
    descStatus,
    lastSync,
    pendingPushes,
    pendingPushCount,
    pendingApprovedCount,
    pushCounts,
  ] = await Promise.all([
    getProducts({
      limit: PAGE_SIZE,
      offset,
      category: sp.category,
      availability: sp.availability as Availability | undefined,
      search: sp.q,
    }),
    getProductFacets(),
    getProductDescriptionStatus(),
    getProductsLastSync(),
    getPendingPushes(100),
    getPendingPushCount(),
    getPendingApprovedCount(),
    getPushCounts(),
  ]);
  const pendingEnrichment = descStatus.without_description;
  const lastSyncLabel = relativeTime(lastSync);
  const liveEnabled = isLivePushEnabled();
  // Show real live pushes when they exist; in training mode (and nothing live
  // yet) show the practice approvals, clearly labeled as such.
  const pushedIsTraining =
    !liveEnabled && pushCounts.pushed === 0 && pushCounts.simulated > 0;
  const pushedCount = pushedIsTraining ? pushCounts.simulated : pushCounts.pushed;

  const inStock = facets.availabilityBreakdown.find(
    (a) => a.name === "InStock",
  );
  const outOfStock = facets.availabilityBreakdown.find(
    (a) => a.name === "OutOfStock",
  );
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const queryString = (overrides: Record<string, string | undefined>) => {
    const next: Record<string, string> = {};
    if (sp.category) next.category = sp.category;
    if (sp.availability) next.availability = sp.availability;
    if (sp.q) next.q = sp.q;
    if (sp.page) next.page = sp.page;
    for (const [k, v] of Object.entries(overrides)) {
      if (v == null || v === "") delete next[k];
      else next[k] = v;
    }
    const usp = new URLSearchParams(next).toString();
    return usp ? `?${usp}` : "";
  };

  return (
    <>
      <PageHeader
        eyebrow="Каталог"
        title="Качване и обогатяване"
        description={`Реален каталог от drinkbring.com${
          source === "supabase"
            ? " (от Supabase)"
            : source === "snapshot"
              ? " (локален snapshot)"
              : ""
        }. Обогатявай с AI и прехвърляй в CloudCart след одобрение.`}
        actions={
          pendingEnrichment > 0 ? (
            <>
              <EnrichButton batchSize={10} />
              <EnrichAllButton pendingCount={pendingEnrichment} />
            </>
          ) : null
        }
      />

      <div className="flex items-center gap-2 text-[11px] text-cream-faint -mt-2">
        <span className="size-1.5 rounded-full bg-brass/70" aria-hidden />
        <span>
          Синхронизация с CloudCart:{" "}
          <span className="text-cream-muted">{lastSyncLabel}</span>
        </span>
        <span>· {total.toLocaleString("bg-BG")} продукта</span>
        <span className="text-cream-faint/70">
          · ръчно обновяване от{" "}
          <Link href="/settings" className="underline hover:text-brass">
            Настройки
          </Link>
        </span>
      </div>

      <PipelineStrip
        total={descStatus.total}
        enriched={descStatus.with_description}
        pending={pendingPushCount}
        pushed={pushedCount}
        pushedIsTraining={pushedIsTraining}
      />

      {pendingPushes.length > 0 ? (
        <PushPanel
          products={pendingPushes.map((p) => ({
            cloudcart_id: p.cloudcart_id,
            name: p.name,
            url: p.url,
            ai_enriched_at: p.ai_enriched_at,
            cloudcart_pushed_at: p.cloudcart_pushed_at,
            approved_at: p.approved_at,
          }))}
          pendingCount={pendingPushCount}
          approvedCount={pendingApprovedCount}
          liveEnabled={liveEnabled}
        />
      ) : null}

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile
          variant="primary"
          label="Активни продукти"
          value={total.toLocaleString("bg-BG")}
          hint="общо в каталога"
          icon={Icons.boxes}
          accent="brass"
        />
        <StatTile
          label="На склад"
          value={(inStock?.count ?? 0).toLocaleString("bg-BG")}
          hint="налични за поръчка"
          icon={Icons.shield}
          accent="success"
        />
        <StatTile
          label="Изчерпани"
          value={(outOfStock?.count ?? 0).toLocaleString("bg-BG")}
          hint="чакат презареждане"
          icon={Icons.pause}
          accent="warning"
        />
        <StatTile
          label="Категории"
          value={String(facets.categories.length || "—")}
          hint="топ 12 покрити"
          icon={Icons.workflow}
        />
      </section>

      {total === 0 ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={Icons.boxes}
              title="Все още няма продукти"
              description="Стартирай сканирането на drinkbring.com: scripts/scrape-drinkbring.mjs"
            />
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Опашка на каталога</CardTitle>
              <CardDescription>
                {sp.q || sp.category || sp.availability
                  ? `Филтрирани: ${total.toLocaleString("bg-BG")} продукта`
                  : `Показваме ${offset + 1}–${Math.min(offset + PAGE_SIZE, total)} от ${total.toLocaleString("bg-BG")}`}
              </CardDescription>
            </div>
            <form className="flex items-center gap-2" action="/catalog">
              {sp.category ? (
                <input type="hidden" name="category" value={sp.category} />
              ) : null}
              {sp.availability ? (
                <input type="hidden" name="availability" value={sp.availability} />
              ) : null}
              <div className="relative">
                <Icons.search
                  aria-hidden
                  className="size-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-cream-faint pointer-events-none"
                />
                <input
                  type="search"
                  name="q"
                  defaultValue={sp.q ?? ""}
                  placeholder="Търси продукт или SKU"
                  className="h-8 w-56 rounded-md border border-line bg-ink-2 pl-7 pr-2 text-xs text-cream placeholder:text-cream-faint focus:border-brass focus:outline-none"
                />
              </div>
              <Button variant="secondary" size="sm" type="submit">
                Търси
              </Button>
            </form>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="mb-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] uppercase tracking-[0.16em] text-cream-faint">
                  Филтрирай по категория
                </span>
                {sp.category || sp.availability || sp.q ? (
                  <Link
                    href="/catalog"
                    className="text-[11px] uppercase tracking-[0.14em] text-cream-faint hover:text-brass transition-colors"
                  >
                    изчисти филтри
                  </Link>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {facets.categories.slice(0, 12).map((cat) => {
                  const active = sp.category === cat.name;
                  return (
                    <Link
                      key={cat.name}
                      href={`/catalog${queryString({ category: active ? undefined : cat.name, page: undefined })}`}
                      title={cat.name}
                      className={
                        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-colors max-w-[22ch] " +
                        (active
                          ? "border-brass bg-brass/10 text-brass"
                          : "border-line text-cream-muted hover:text-cream hover:border-line-strong")
                      }
                    >
                      <span className="truncate">{cat.name}</span>
                      <span className="text-cream-faint tabular-nums shrink-0">
                        {cat.count}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>

            <Table>
              <THead>
                <Tr>
                  <Th>Продукт</Th>
                  <Th>Категория</Th>
                  <Th>Бранд</Th>
                  <Th className="text-right">Цена</Th>
                  <Th>Наличност</Th>
                  <Th className="text-right">Действие</Th>
                </Tr>
              </THead>
              <TBody>
                {rows.map((p) => {
                  const avail =
                    p.availability && availabilityMeta[p.availability]
                      ? availabilityMeta[p.availability]
                      : {
                          tone: "neutral" as BadgeTone,
                          label: p.availability ?? "—",
                        };
                  return (
                    <Tr key={p.url}>
                      <Td>
                        <div className="flex items-center gap-3 min-w-0">
                          {p.image ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={p.image}
                              alt=""
                              loading="lazy"
                              className="size-10 rounded border border-line bg-ink-2 object-contain shrink-0"
                            />
                          ) : (
                            <div className="size-10 rounded border border-line bg-ink-2 shrink-0 grid place-items-center text-cream-faint">
                              <Icons.image className="size-4" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-medium text-cream truncate max-w-[24ch] sm:max-w-[36ch]">
                              {p.name}
                            </div>
                            <div className="text-[11px] text-cream-faint mono-num">
                              SKU {p.sku ?? "—"}
                            </div>
                          </div>
                        </div>
                      </Td>
                      <Td className="text-cream-muted text-xs">
                        {p.category ?? "—"}
                      </Td>
                      <Td className="text-cream-muted text-xs">
                        {p.brand_name ?? "—"}
                      </Td>
                      <Td className="text-right tabular-nums text-cream">
                        {formatPrice(p)}
                      </Td>
                      <Td>
                        <Badge tone={avail.tone}>{avail.label}</Badge>
                      </Td>
                      <Td className="text-right">
                        <Button variant="ghost" size="sm" asChild>
                          <a
                            href={p.url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <Icons.external /> Отвори
                          </a>
                        </Button>
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </Table>

            <nav className="flex items-center justify-between mt-4 text-xs text-cream-faint">
              <span>
                Страница {page} от {lastPage}
              </span>
              <div className="flex items-center gap-2">
                {page > 1 ? (
                  <Button variant="secondary" size="sm" asChild>
                    <Link
                      href={`/catalog${queryString({ page: String(page - 1) })}`}
                    >
                      <Icons.chevronLeft /> Назад
                    </Link>
                  </Button>
                ) : null}
                {page < lastPage ? (
                  <Button variant="secondary" size="sm" asChild>
                    <Link
                      href={`/catalog${queryString({ page: String(page + 1) })}`}
                    >
                      Напред <Icons.chevronRight />
                    </Link>
                  </Button>
                ) : null}
              </div>
            </nav>
          </CardContent>
        </Card>
      )}

      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Топ категории</CardTitle>
              <CardDescription>
                По брой продукти в каталога
              </CardDescription>
            </div>
            <Icons.workflow className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-2">
            {facets.categories.slice(0, 8).map((c) => (
              <div
                key={c.name}
                className="flex items-center justify-between border-b border-line/60 last:border-0 pb-2 last:pb-0"
              >
                <span className="text-sm text-cream-muted truncate pr-3">
                  {c.name}
                </span>
                <span className="text-cream tabular-nums text-xs">
                  {c.count}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Топ брандове</CardTitle>
              <CardDescription>Каталожно покритие</CardDescription>
            </div>
            <Icons.gem className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-2">
            {facets.brands.slice(0, 8).map((b) => (
              <div
                key={b.name}
                className="flex items-center justify-between border-b border-line/60 last:border-0 pb-2 last:pb-0"
              >
                <span className="text-sm text-cream-muted truncate pr-3">
                  {b.name}
                </span>
                <span className="text-cream tabular-nums text-xs">
                  {b.count}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>AI обогатяване</CardTitle>
              <CardDescription>
                {pendingEnrichment > 0
                  ? `${pendingEnrichment.toLocaleString("bg-BG")} продукта чакат пренаписване`
                  : "Всички продукти имат AI описание"}
              </CardDescription>
            </div>
            <Icons.sparkles className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-3">
            <SectionLabel>Какво прави Claude</SectionLabel>
            <ul className="space-y-1.5 text-xs text-cream-muted">
              <li>· Пренаписва скрейпнатата маркетингова реклама</li>
              <li>· 60–120 думи, 2 кратки абзаца на български</li>
              <li>· Ароматни ноти и контекст на ползване</li>
              <li>· Без „купи СЕГА“ и без здравни обещания</li>
            </ul>
            <div className="text-[11px] text-cream-faint pt-1">
              Готови: {descStatus.with_description.toLocaleString("bg-BG")} /{" "}
              {descStatus.total.toLocaleString("bg-BG")}
            </div>
            {pendingEnrichment > 0 ? (
              <div className="flex justify-end pt-1">
                <EnrichButton batchSize={10} />
              </div>
            ) : null}
          </CardContent>
        </Card>
      </section>
    </>
  );
}
