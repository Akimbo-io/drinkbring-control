import { PageHeader } from "@/components/ui/sectiontitle";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Icons } from "@/components/ui/icons";
import { EmptyState } from "@/components/ui/empty";
import { ModeBanner } from "@/components/ui/mode-badge";
import { NewArticleButton } from "@/components/blog/composer";
import { ArticleCard } from "@/components/blog/article-card";
import { getBlogPosts } from "@/lib/blog";

export const dynamic = "force-dynamic";

export default async function BlogPage() {
  // Master switch for live publishing — read server-side so the UI can show
  // the mode BEFORE anyone clicks publish (never leak the env name to users).
  const publishLive = process.env.BLOG_PUBLISH_ENABLED === "true";
  const posts = await getBlogPosts(25);
  const drafts = posts.filter((p) => p.status === "draft").length;
  const inReview = posts.filter((p) => p.status === "in_review").length;
  const published = posts.filter((p) => p.status === "published").length;

  return (
    <>
      <PageHeader
        eyebrow="SEO Блог"
        title="Блог статии"
        description="AI пише чернова по каталога, човек преглежда и публикува. Продуктите, цените и линковете идват само от реалния каталог."
        actions={<NewArticleButton />}
      />

      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 space-y-5">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Статии</CardTitle>
                <CardDescription>
                  {posts.length === 0
                    ? "Все още няма генерирани статии"
                    : `${drafts} чернови · ${inReview} за преглед · ${published} публикувани`}
                </CardDescription>
              </div>
              <Icons.pen className="text-brass size-5" />
            </CardHeader>
            <CardContent className="space-y-3">
              {!publishLive ? <ModeBanner live={false} /> : null}
              {posts.length === 0 ? (
                <EmptyState
                  icon={Icons.pen}
                  title="Все още няма статии"
                  description="Натисни „Нова статия“ — избери тема от 12-седмичния план или задай своя. Агентът пише по каталога: реални продукти, реални цени, реални линкове."
                />
              ) : (
                posts.map((p) => (
                  <ArticleCard key={p.id} post={p} publishLive={publishLive} />
                ))
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Как работи</CardTitle>
                <CardDescription>Стандартът на блога</CardDescription>
              </div>
              <Icons.shield className="text-brass size-5" />
            </CardHeader>
            <CardContent>
              <ul className="space-y-2.5 text-xs text-cream-muted leading-relaxed">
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
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>График</CardTitle>
                <CardDescription>Каданс за нов домейн</CardDescription>
              </div>
              <Icons.calendar className="text-brass size-5" />
            </CardHeader>
            <CardContent>
              <ul className="space-y-2 text-xs text-cream-muted leading-relaxed">
                <li>
                  <span className="text-cream">Седмици 1–12:</span> 2 статии/седмица
                  (вторник + четвъртък, ~10:00). Никога повече от това на нов домейн.
                </li>
                <li>
                  <span className="text-cream">Месец 4+:</span> 3–5/седмица при растящо
                  доверие.
                </li>
                <li>
                  <span className="text-cream">Индексиране:</span> първи резултати след
                  30–45 дни; топ-20 позиции около месец 2–3.
                </li>
                <li className="text-cream-faint">
                  Преглед на човек: ~30–45 мин на статия преди публикуване.
                </li>
              </ul>
            </CardContent>
          </Card>
        </div>
      </section>
    </>
  );
}
