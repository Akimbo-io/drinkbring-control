import { PageHeader } from "@/components/ui/sectiontitle";
import { listReviewBatches } from "@/lib/review-batches";
import { ReviewQueueList } from "@/components/catalog/review-queue-list";

export const dynamic = "force-dynamic";

export default async function CatalogQueuePage() {
  const batches = await listReviewBatches();
  const totalRemaining = batches.reduce((s, b) => s + b.remaining, 0);
  const totalProducts = batches.reduce((s, b) => s + b.total, 0);

  return (
    <>
      <PageHeader
        eyebrow="Каталог · За одобрение"
        title="За одобрение от Фрина"
        description={
          totalProducts > 0
            ? `${totalRemaining.toLocaleString("bg-BG")} продукта чакат одобрение · ${totalProducts.toLocaleString("bg-BG")} общо`
            : "Подготвените партиди за одобрение се появяват тук."
        }
      />
      <ReviewQueueList batches={batches} />
    </>
  );
}
