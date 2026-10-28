import { PageHeader } from "@/components/ui/sectiontitle";
import { ReconcilePanel } from "@/components/catalog/reconcile-panel";
import { getLastStockDiff } from "@/lib/stock-diff-store";

export const dynamic = "force-dynamic";

export default async function CatalogReconcilePage() {
  // The last uploaded file's result, so a reload (or a colleague) sees it again.
  const last = await getLastStockDiff();
  return (
    <>
      <PageHeader
        eyebrow="Каталог · За редакция"
        title="За редакция"
        description="Качи актуалния файл „Стоки“ от Microinvest. Свързваме продуктите по код и показваме къде количеството или цената в сайта се различава от склада."
      />
      <ReconcilePanel initial={last} />
    </>
  );
}
