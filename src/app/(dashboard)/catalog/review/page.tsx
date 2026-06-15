import { PageHeader } from "@/components/ui/sectiontitle";
import { listCategories, type CcCategory } from "@/lib/cloudcart";
import { ReviewSheet } from "@/components/catalog/review-sheet";

export const dynamic = "force-dynamic";

export default async function CatalogReviewPage() {
  // Categories power the per-row picker. Fetched server-side (the dashboard is
  // already auth-gated); fail soft to an empty list so the page still loads and
  // rows keep their auto-detected category id.
  let categories: CcCategory[] = [];
  try {
    categories = await listCategories();
  } catch {
    categories = [];
  }

  return (
    <>
      <PageHeader
        eyebrow="Каталог · Качване от файл"
        title="Преглед и одобрение"
        description="Редактирай редовете, избери категория и одобри всеки продукт поотделно. Одобреният продукт се създава в CloudCart като чернова."
      />
      <ReviewSheet categories={categories} />
    </>
  );
}
