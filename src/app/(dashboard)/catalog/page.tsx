import Link from "next/link";
import { PageHeader, SectionLabel } from "@/components/ui/sectiontitle";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ModeBadge } from "@/components/ui/mode-badge";
import { Icons } from "@/components/ui/icons";
import {
  getProductFacets,
  getProductDescriptionStatus,
  getProductsLastSync,
  getProducts,
  getProductsByCloudcartIds,
} from "@/lib/products";
import { EnrichButton } from "@/components/catalog/enrich-button";
import { ProductWindowNote } from "@/components/ui/product-window-note";
import { getProductWindowMonths } from "@/lib/product-window-settings";
import { EnrichAllButton } from "@/components/catalog/enrich-all-button";
import { SheetUploadCard } from "@/components/catalog/sheet-upload-card";
import {
  ImportSheetButton,
  SHEET_UPLOAD_ANCHOR,
} from "@/components/catalog/import-button";
import { StageTabs, type CatalogStage } from "@/components/catalog/stage-tabs";
import { CatalogTable } from "@/components/catalog/catalog-table";
import { CompetitorPriceLookup } from "@/components/catalog/competitor-price-lookup";
import { CatalogPager } from "@/components/catalog/catalog-pager";
import type { CatalogRow } from "@/components/catalog/catalog-row";
import {
  getPendingPushes,
  getPendingPushCount,
  getPendingApprovedCount,
  isLivePushEnabled,
} from "@/lib/push";

const PAGE_SIZE = 50;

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

const VALID_STAGES: CatalogStage[] = ["no-desc", "approve", "to-push"];

function parseStage(raw: string | string[] | undefined): CatalogStage {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return VALID_STAGES.includes(v as CatalogStage)
    ? (v as CatalogStage)
    : "approve";
}

export default async function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const sp = await searchParams;
  const stage = parseStage(sp.stage);
  const pageRaw = Array.isArray(sp.page) ? sp.page[0] : sp.page;
  const page = Math.max(1, Number.parseInt(pageRaw ?? "1", 10) || 1);
  const offset = (page - 1) * PAGE_SIZE;

  // Counts are always fetched — they drive the stage tabs regardless of which
  // stage is active. Real loaders only, no fabricated totals.
  const [facets, descStatus, lastSync, pendingPushCount, approvedCount, windowMonths] =
    await Promise.all([
      getProductFacets(),
      getProductDescriptionStatus(),
      getProductsLastSync(),
      getPendingPushCount(),
      getPendingApprovedCount(),
      getProductWindowMonths(),
    ]);

  const liveEnabled = await isLivePushEnabled();
  const pendingEnrichment = descStatus.without_description;

  // The three funnel stages, every count read from the SAME pending-push view
  // so a tab's badge can never disagree with the list inside it:
  //   no-desc  → products with no AI text yet
  //   approve  → have AI text, still waiting for an operator's approval
  //   to-push  → approved, ready to upload (rows leave the view once pushed)
  // (An earlier version counted "to-push" from the push LOG while listing rows
  //  from the view — the view never holds pushed rows, so it showed "1" over an
  //  empty list. Deriving both from approvedCount fixes that for good.)
  const stageCounts: Record<CatalogStage, number> = {
    "no-desc": descStatus.without_description,
    approve: Math.max(pendingPushCount - approvedCount, 0),
    "to-push": approvedCount,
  };

  // Fetch the active stage's row set.
  //   approve / to-push → getPendingPushes (queue), backfilled with category +
  //     price from the products table (the queue rows lack them).
  //   no-desc → getProducts, filtered to ai_description IS NULL in the DB.
  let rows: CatalogRow[] = [];
  let stageTotal = 0;
  let stageNoun = "за одобрение";
  const selectable = stage === "approve" || stage === "to-push";

  if (selectable) {
    const pending = await getPendingPushes(200);
    // Split the SAME queue by approval so each tab's list matches its count:
    //   to-push  → already approved, waiting to be uploaded ("За качване")
    //   approve  → not yet approved ("За одобрение")
    // No row here is pushed — the view drops products the instant they land on
    // the live shop, so we never split on cloudcart_pushed_at.
    const subset =
      stage === "to-push"
        ? pending.filter((p) => p.approved_at)
        : pending.filter((p) => !p.approved_at);

    const meta = await getProductsByCloudcartIds(
      subset.map((p) => p.cloudcart_id),
    );

    const mapped: CatalogRow[] = subset.map((p) => {
      const m = meta.get(p.cloudcart_id);
      const aiStatus: CatalogRow["aiStatus"] =
        stage === "to-push" ? "approved" : "approve";
      return {
        cloudcartId: p.cloudcart_id,
        name: p.name,
        url: p.url,
        sku: m?.sku ?? null,
        category: m?.category ?? null,
        price: m?.price ?? null,
        image: m?.image ?? null,
        aiStatus,
        updatedAt:
          p.approved_at ?? p.cloudcart_pushed_at ?? p.ai_enriched_at ?? null,
        fallbackText: p.proposed_description ?? p.approved_text ?? null,
      };
    });

    stageTotal =
      stage === "approve"
        ? Math.max(pendingPushCount - approvedCount, mapped.length)
        : Math.max(approvedCount, mapped.length);
    stageNoun = stage === "approve" ? "за одобрение" : "за качване";
    rows = mapped.slice(offset, offset + PAGE_SIZE);
  } else {
    // no-desc — products still awaiting an AI description. The filter runs in
    // the DB (missingAiDescription), so paging is correct: the old code paged
    // first, then filtered client-side, which emptied the page whenever page 1
    // happened to be already-enriched rows (the first ~50 by name all were).
    const productPage = await getProducts({
      limit: PAGE_SIZE,
      offset,
      missingAiDescription: true,
    });
    stageTotal = productPage.total; // == descStatus.without_description
    stageNoun = "чакат описание";
    rows = productPage.rows.map((r) => ({
      // Lets the row open the review modal right after its text is generated.
      cloudcartId: r.cloudcart_id ?? null,
      name: r.name,
      url: r.url,
      sku: r.sku,
      category: r.category,
      price: r.price,
      image: r.image,
      aiStatus: "none", // by definition these have no AI description yet
      updatedAt: r.scraped_at ?? null,
      fallbackText: null,
    }));
  }

  const lastSyncLabel = relativeTime(lastSync);
  const outOfStock = facets.availabilityBreakdown.find(
    (a) => a.name === "OutOfStock",
  );

  return (
    <>
      <PageHeader
        eyebrow="Каталог"
        title="Продукти"
        description={`${descStatus.total.toLocaleString("bg-BG")} продукта · синхронизирани с CloudCart · обновено ${lastSyncLabel}`}
        actions={
          <>
            <Button asChild variant="ghost">
              <Link href="/catalog/queue?tab=za-redakcia">
                <Icons.edit /> За редакция
              </Link>
            </Button>
            <ImportSheetButton />
            {pendingEnrichment > 0 ? (
              <EnrichAllButton pendingCount={pendingEnrichment} />
            ) : null}
          </>
        }
      />

      <div className="-mt-2 flex flex-wrap items-center gap-2 text-[11px] text-cream-faint">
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
          <Link href="/settings" className="-my-2 inline-flex items-center py-2 underline hover:text-brass">
            Настройки
          </Link>
        </span>
      </div>
      <ProductWindowNote months={windowMonths} />

      {/* Competitor price lookup — search ANY bottle across every competitor,
          even ones we don't stock. Distinct from the in-stage filter inside
          CatalogTable below (which only re-orders the loaded rows). */}
      <CompetitorPriceLookup />

      {/* Stage tabs + in-stage filter/sort share one row to save vertical space
          (the table owns search/sort, so they're passed in as `tabs`). The
          AI-coverage progress bar sits just beneath. */}
      <CatalogTable
        rows={rows}
        stageTotal={stageTotal}
        liveEnabled={liveEnabled}
        selectable={selectable}
        enrichable={stage === "no-desc"}
        tabs={
          <>
            <StageTabs active={stage} counts={stageCounts} />
            <span className="flex items-center gap-1.5 text-[11px] text-cream-faint">
              <ModeBadge live={liveEnabled} />
            </span>
          </>
        }
        coverage={
          <CoverageBar
            total={descStatus.total}
            enriched={descStatus.with_description}
          />
        }
      />

      <CatalogPager
        page={page}
        pageSize={PAGE_SIZE}
        stageTotal={stageTotal}
        stageNoun={stageNoun}
        catalogTotal={descStatus.total}
        stageParam={stage === "approve" ? null : stage}
      />

      <div id={SHEET_UPLOAD_ANCHOR} className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* New product upload from sheet (the real import flow). */}
        <SheetUploadCard />

        {/* AI enrichment for existing scraped products. */}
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
            <Icons.sparkles className="size-5 text-brass" />
          </CardHeader>
          <CardContent className="space-y-3">
            <SectionLabel>Какво прави Claude</SectionLabel>
            <ul className="space-y-1.5 text-xs text-cream-muted">
              <li className="flex gap-2">
                <span className="shrink-0 text-brass" aria-hidden>·</span>
                <span>150–250 думи, 3–4 кратки абзаца на български</span>
              </li>
              <li className="flex gap-2">
                <span className="shrink-0 text-brass" aria-hidden>·</span>
                <span>Запазва проверимите факти от оригиналното описание</span>
              </li>
              <li className="flex gap-2">
                <span className="shrink-0 text-brass" aria-hidden>·</span>
                <span>Вкусов профил + сервиране и съчетаване</span>
              </li>
              <li className="flex gap-2">
                <span className="shrink-0 text-brass" aria-hidden>·</span>
                <span>Без „Купи СЕГА“ и без здравни обещания</span>
              </li>
            </ul>
            {/* Status + action share one row (divider above) so the CTA anchors
                the card instead of floating loose in the bottom-right corner. */}
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-line pt-4">
              <span className="text-[11px] text-cream-faint tabular-nums">
                Готови {descStatus.with_description.toLocaleString("bg-BG")} /{" "}
                {descStatus.total.toLocaleString("bg-BG")} продукта
              </span>
              {pendingEnrichment > 0 ? (
                <EnrichButton batchSize={10} />
              ) : (
                <span className="flex items-center gap-1.5 text-xs text-success">
                  <Icons.check className="size-3.5" />
                  Всичко обогатено
                </span>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

/** AI-coverage progress bar kept from the old PipelineStrip (server-safe). */
function CoverageBar({ total, enriched }: { total: number; enriched: number }) {
  const pct = total > 0 ? Math.round((enriched / total) * 100) : 0;
  const num = (n: number) => n.toLocaleString("bg-BG");
  return (
    <div className="flex items-center gap-3">
      <div
        role="progressbar"
        aria-label="Продукти с готово AI описание"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={enriched}
        aria-valuetext={`${num(enriched)} от ${num(total)} продукта (${pct}%)`}
        className="h-1.5 flex-1 overflow-hidden rounded-full border border-line/60 bg-surface-2"
      >
        <div
          className="h-full rounded-full bg-brass"
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="whitespace-nowrap text-[11px] tabular-nums text-cream-faint">
        {num(enriched)} с AI описание · {pct}%
      </span>
    </div>
  );
}
