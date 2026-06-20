import { PageHeader } from "@/components/ui/sectiontitle";
import { Icons } from "@/components/ui/icons";
import { ModeBanner } from "@/components/ui/mode-badge";
import { NewArticleButton } from "@/components/blog/composer";
import { BlogQueue } from "@/components/blog/blog-queue";
import { CadenceRibbon } from "@/components/blog/cadence-ribbon";
import { getBlogPosts, getPublishedTimeline } from "@/lib/blog";
import { computeCadence } from "@/lib/blog-cadence";

export const dynamic = "force-dynamic";

export default async function BlogPage() {
  // Master switch for live publishing — read server-side so the UI can show
  // the mode BEFORE anyone clicks publish (never leak the env name to users).
  const publishLive = process.env.BLOG_PUBLISH_ENABLED === "true";
  const [posts, timeline] = await Promise.all([
    getBlogPosts(25),
    getPublishedTimeline(),
  ]);
  const cadence = computeCadence(timeline, new Date());

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5">
      <PageHeader
        eyebrow="SEO Блог"
        title="Блог статии"
        description="AI пише чернова по каталога, човек преглежда и публикува. Продуктите, цените и линковете идват само от реалния каталог."
        actions={<NewArticleButton />}
      />

      {/* The live "are we on schedule?" verdict, leading the page. */}
      <CadenceRibbon cadence={cadence} />

      {/* Training-mode warning is unmissable, above the work. */}
      {!publishLive ? <ModeBanner live={false} /> : null}

      {/* The work queue: counts-as-tabs + search over the article list. */}
      <BlogQueue
        posts={posts}
        publishLive={publishLive}
        totalPublished={cadence.totalPublished}
      />

      {/* Read-once onboarding — demoted to a collapsed disclosure, not deleted. */}
      <details className="group rounded-lg border border-line bg-surface-2/40">
        <summary className="flex cursor-pointer select-none list-none items-center gap-2 px-5 py-3.5 text-sm text-cream [&::-webkit-details-marker]:hidden">
          <Icons.shield className="size-4 shrink-0 text-brass" aria-hidden />
          <span>Как работи блогът</span>
          <span className="ml-auto hidden text-[11px] text-cream-faint sm:block">
            Стандартът на блога
          </span>
          <Icons.chevronDown
            className="size-4 shrink-0 text-cream-faint transition-transform group-open:rotate-180"
            aria-hidden
          />
        </summary>
        <ul className="space-y-2.5 border-t border-line px-5 pb-5 pt-4 text-xs text-cream-muted leading-relaxed">
          <li>
            <span className="text-cream">1. Бриф</span> — тема + ключова дума (или ред
            от 12-седмичния план).
          </li>
          <li>
            <span className="text-cream">2. Чернова</span> — 1 200–2 800 думи на
            български: snippet-отговор, „Как избрахме“, FAQ, JSON-LD схема.
          </li>
          <li>
            <span className="text-cream">3. Продуктови карти</span> — 2–3 реални
            продукта от каталога с истински цени и „Купи“ линкове. AI не може да
            измисли продукт.
          </li>
          <li>
            <span className="text-cream">4. Преглед</span> — автоматичен чеклист по
            стандарта + човешки преглед на текста.
          </li>
          <li>
            <span className="text-cream">5. Публикуване</span> — в CloudCart блога
            като неактивна статия; активира се ръчно след финален оглед.
          </li>
        </ul>
      </details>
    </div>
  );
}
