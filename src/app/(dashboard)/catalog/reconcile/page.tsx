import { PageHeader } from "@/components/ui/sectiontitle";
import { ReconcilePanel } from "@/components/catalog/reconcile-panel";

export const dynamic = "force-dynamic";

export default function CatalogReconcilePage() {
  return (
    <>
      <PageHeader
        eyebrow="Каталог · Сверка"
        title="Сверка на цени и наличност"
        description="Качи актуалния файл от Microinvest. Свързваме продуктите по код и показваме къде цената в магазина се различава или наличността онлайн е 0, докато имаш стока. Нищо не се променя в магазина."
      />
      <ReconcilePanel />
    </>
  );
}
