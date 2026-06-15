import Link from "next/link";
import { PageHeader, SectionLabel } from "@/components/ui/sectiontitle";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Icons } from "@/components/ui/icons";
import {
  getProductFacets,
  getProductDescriptionStatus,
  getProductsLastSync,
} from "@/lib/products";
import { EnrichButton } from "@/components/catalog/enrich-button";
import { EnrichAllButton } from "@/components/catalog/enrich-all-button";
import { PushPanel } from "@/components/catalog/push-panel";
import { PipelineStrip } from "@/components/catalog/pipeline-strip";
import { SheetUploadCard } from "@/components/catalog/sheet-upload-card";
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

export default async function CatalogPage() {
  const [
    facets,
    descStatus,
    lastSync,
    pendingPushes,
    pendingPushCount,
    pendingApprovedCount,
    pushCounts,
  ] = await Promise.all([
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
  const pushedIsTraining =
    !liveEnabled && pushCounts.pushed === 0 && pushCounts.simulated > 0;
  const pushedCount = pushedIsTraining ? pushCounts.simulated : pushCounts.pushed;

  const outOfStock = facets.availabilityBreakdown.find(
    (a) => a.name === "OutOfStock",
  );

  return (
    <>
      <PageHeader
        eyebrow="Каталог"
        title="Качване и обогатяване"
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
          Последна синхронизация:{" "}
          <span className="text-cream-muted">{lastSyncLabel}</span>
        </span>
        {outOfStock && outOfStock.count > 0 ? (
          <span>
            ·{" "}
            <span className="text-warning tabular-nums">
              {outOfStock.count.toLocaleString("bg-BG")} изчерпани
            </span>
          </span>
        ) : null}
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* New product upload from sheet */}
        <SheetUploadCard />

        {/* AI enrichment for existing scraped products */}
        <Card>
          <CardHeader>
            <div>
              <CardTitle>AI обогатяване</CardTitle>
              <CardDescription>
                {pendingEnrichment > 0
                  ? `${pendingEnrichment.toLocaleString("bg-BG")} съществуващи продукта чакат пренаписване`
                  : "Всички съществуващи продукти имат AI описание"}
              </CardDescription>
            </div>
            <Icons.sparkles className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-3">
            <SectionLabel>Какво прави Claude</SectionLabel>
            <ul className="space-y-1.5 text-xs text-cream-muted">
              <li>· 150–250 думи, 3–4 кратки абзаца на български</li>
              <li>· Запазва проверимите факти от оригиналното описание</li>
              <li>· Вкусов профил + сервиране и съчетаване</li>
              <li>· Без „Купи СЕГА" и без здравни обещания</li>
            </ul>
            <div className="text-[11px] text-cream-faint pt-1">
              Готови: {descStatus.with_description.toLocaleString("bg-BG")} /{" "}
              {descStatus.total.toLocaleString("bg-BG")} продукта
            </div>
            {pendingEnrichment > 0 ? (
              <div className="flex justify-end pt-1">
                <EnrichButton batchSize={10} />
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-xs text-success pt-1">
                <Icons.check className="size-3.5" />
                Всичко обогатено
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
