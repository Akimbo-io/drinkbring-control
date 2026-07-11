import { PageHeader } from "@/components/ui/sectiontitle";
import { AdComposer } from "@/components/social/ad-composer";
import { isLiveMode } from "@/lib/app-settings";

export const dynamic = "force-dynamic";

export default async function SocialAdPage() {
  const liveEnabled = await isLiveMode();

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Социални"
        title="Създай реклама"
        description="Статична рекламна снимка от истинската снимка на продукта — за Instagram и Facebook. Избери бутилка, напиши текста и генерирай. Работи с всеки продукт; за оферта с −XX% използвай „Оферта“."
      />
      <AdComposer live={liveEnabled} />
    </div>
  );
}
