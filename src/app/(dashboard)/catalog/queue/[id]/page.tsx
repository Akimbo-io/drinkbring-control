import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/sectiontitle";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { listCategories, type CcCategory } from "@/lib/cloudcart";
import { getReviewBatch } from "@/lib/review-batches";
import { ReviewSheet } from "@/components/catalog/review-sheet";

export const dynamic = "force-dynamic";

export default async function CatalogQueueBatchPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const batch = await getReviewBatch(id);
  if (!batch) notFound();

  // Categories power the per-row picker, same as /catalog/review. Fail soft.
  let categories: CcCategory[] = [];
  try {
    categories = await listCategories();
  } catch {
    categories = [];
  }

  return (
    <>
      <PageHeader
        eyebrow="Каталог · За одобрение"
        title={batch.title}
        description={
          batch.note
            ? batch.note
            : "Прегледай, редактирай при нужда и одобри всеки продукт. Промените се запазват автоматично."
        }
        actions={
          <Button asChild variant="ghost">
            <Link href="/catalog/queue">
              <Icons.chevronLeft /> Към списъка
            </Link>
          </Button>
        }
      />
      <ReviewSheet categories={categories} batchId={batch.id} initialState={batch.state} />
    </>
  );
}
