import { PageHeader } from "@/components/ui/sectiontitle";
import { listReviewBatches } from "@/lib/review-batches";
import { ReviewQueueList } from "@/components/catalog/review-queue-list";
import { QueueTabs, parseQueueTab } from "@/components/catalog/queue-tabs";
import { ZaRedakciaPanel } from "@/components/catalog/za-redakcia-panel";
import { getStoredZaRedakcia } from "@/lib/za-redakcia-store";
import { getProductWindowMonths } from "@/lib/product-window-settings";
import { filterRows } from "@/lib/reconcile";
import { needsRefresh, splitByWindow } from "@/lib/za-redakcia";

export const dynamic = "force-dynamic";

export default async function CatalogQueuePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const sp = await searchParams;
  const tab = parseQueueTab(sp.tab);

  // Both are cheap reads (batch cards without state blobs, one settings row),
  // so the two tab counts are always shown.
  const [batches, za, windowMonths] = await Promise.all([
    listReviewBatches(),
    getStoredZaRedakcia(),
    getProductWindowMonths(),
  ]);
  const totalRemaining = batches.reduce((s, b) => s + b.remaining, 0);
  const totalProducts = batches.reduce((s, b) => s + b.total, 0);
  // listReviewBatches is newest first.
  const newestBatchAt = batches[0]?.createdAt ?? null;
  const zaCount = za ? filterRows(splitByWindow(za.rows, windowMonths).recent, "all").length : null;

  return (
    <>
      <PageHeader
        eyebrow="Каталог · За одобрение"
        title="За одобрение от Фрина"
        description={
          tab === "za-redakcia"
            ? "Продуктите от последния качен файл, които вече са в магазина, но количеството или цената в сайта се различава от файла."
            : totalProducts > 0
              ? `${totalRemaining.toLocaleString("bg-BG")} продукта чакат одобрение · ${totalProducts.toLocaleString("bg-BG")} общо`
              : "Подготвените партиди за одобрение се появяват тук."
        }
      />
      <QueueTabs active={tab} counts={{ batches: totalRemaining, "za-redakcia": zaCount }} />
      {tab === "za-redakcia" ? (
        <ZaRedakciaPanel
          initial={za}
          autoRefresh={needsRefresh(za, newestBatchAt)}
          windowMonths={windowMonths}
        />
      ) : (
        <ReviewQueueList batches={batches} />
      )}
    </>
  );
}
