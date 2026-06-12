import { PageHeader } from "@/components/ui/sectiontitle";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { EmptyState } from "@/components/ui/empty";
import { GenerateDigestButton } from "@/components/digest/generate-button";
import { getDigests, type NewsDigest } from "@/lib/digest";
import { DIGEST_CATEGORIES } from "@/lib/news-digest";
import { FEEDS } from "@/lib/news";

export const dynamic = "force-dynamic";

function formatDate(iso: string): string {
  return new Date(iso + "T00:00:00").toLocaleDateString("bg-BG", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

const CATEGORY_ICON: Record<string, keyof typeof Icons> = {
  "Пазар и тенденции": "trendUp",
  "Конкуренция и търговия": "radar",
  "Регулации и акцизи": "flag",
  "Продукти и брандове": "wine",
};

export default async function DigestPage() {
  const digests = await getDigests(14);
  const latest: NewsDigest | undefined = digests[0];
  const history = digests.slice(1);

  return (
    <>
      <PageHeader
        eyebrow="Дайджест"
        title="Новини от бранша"
        description="Сутрешна селекция за Пламен: пазар на напитки, търговия и регулации — само това, което си струва."
        actions={<GenerateDigestButton />}
      />

      {!latest ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={Icons.newspaper}
              title="Все още няма дайджест"
              description="Натисни „Генерирай сега“ — агентът ще прегледа 7 източника и ще избере най-важното. Всяка сутрин в 08:00 това става автоматично."
            />
          </CardContent>
        </Card>
      ) : (
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 space-y-5">
            <Card>
              <CardHeader>
                <div>
                  <CardTitle className="capitalize">
                    {formatDate(latest.digest_date)}
                  </CardTitle>
                  <CardDescription>
                    {latest.items.length} избрани от {latest.items_scanned} прегледани
                    заглавия
                  </CardDescription>
                </div>
                <Icons.newspaper className="text-brass size-5" />
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="rounded-md border border-brass/30 bg-brass/5 p-4">
                  {/* h4 (not SectionLabel/h2): keeps heading order under the h3 CardTitle */}
                  <h4 className="text-[11px] uppercase tracking-[0.16em] text-cream-faint mb-3">
                    Накратко
                  </h4>
                  <p className="text-sm text-cream leading-relaxed mt-1.5">
                    {latest.lead_md}
                  </p>
                </div>

                {latest.items.length === 0 ? (
                  <p className="text-xs text-cream-faint">
                    Няма избрани материали за деня.
                  </p>
                ) : (
                  DIGEST_CATEGORIES.filter((cat) =>
                    latest.items.some((it) => it.category === cat),
                  ).map((cat) => {
                    const CatIcon = Icons[CATEGORY_ICON[cat] ?? "newspaper"];
                    return (
                      <div key={cat}>
                        <div className="flex items-center gap-2 mb-2">
                          <CatIcon className="size-3.5 text-brass" />
                          <h4 className="text-[11px] uppercase tracking-[0.16em] text-cream-faint">
                            {cat}
                          </h4>
                        </div>
                        <div className="space-y-2">
                          {latest.items
                            .filter((it) => it.category === cat)
                            .map((it) => (
                              <a
                                key={it.url}
                                href={it.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="block rounded-md border border-line bg-surface-2/40 p-3 hover:bg-surface-2/80 hover:border-line-strong transition-colors"
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0">
                                    <div className="text-sm text-cream font-medium leading-snug">
                                      {it.title_bg}
                                    </div>
                                    <p className="text-xs text-cream-muted mt-1 leading-relaxed">
                                      {it.summary_bg}
                                    </p>
                                    <div className="flex items-center gap-2 mt-1.5 text-[11px] text-cream-faint">
                                      <span>{it.source}</span>
                                      {it.published_at ? (
                                        <>
                                          <span>·</span>
                                          <span>
                                            {new Date(it.published_at).toLocaleDateString(
                                              "bg-BG",
                                              { day: "numeric", month: "short" },
                                            )}
                                          </span>
                                        </>
                                      ) : null}
                                      {it.lang === "en" ? (
                                        <>
                                          <span>·</span>
                                          <span className="uppercase tracking-wider">EN</span>
                                        </>
                                      ) : null}
                                    </div>
                                  </div>
                                  <Icons.external className="size-3.5 text-cream-faint shrink-0 mt-0.5" />
                                </div>
                              </a>
                            ))}
                        </div>
                      </div>
                    );
                  })
                )}
              </CardContent>
            </Card>
          </div>

          <div className="space-y-5">
            <Card>
              <CardHeader>
                <div>
                  <CardTitle>Източници</CardTitle>
                  <CardDescription>Какво беше прегледано</CardDescription>
                </div>
                <Icons.globe className="text-brass size-5" />
              </CardHeader>
              <CardContent>
                <ul className="space-y-2">
                  {FEEDS.map((feed) => {
                    const stat = latest.sources.find((s) => s.id === feed.id);
                    const failed = Boolean(stat?.error);
                    return (
                      <li
                        key={feed.id}
                        className="flex items-center justify-between gap-2 text-sm"
                      >
                        <div className="min-w-0">
                          <span className="text-cream">{feed.name}</span>
                          <span className="text-[11px] text-cream-faint ml-2 uppercase tracking-wider">
                            {feed.lang}
                          </span>
                        </div>
                        {failed ? (
                          <Badge tone="danger">грешка</Badge>
                        ) : (
                          <span className="text-xs text-cream-faint tabular-nums shrink-0">
                            {stat?.fetched ?? 0} заглавия
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div>
                  <CardTitle>Архив</CardTitle>
                  <CardDescription>Последните 2 седмици</CardDescription>
                </div>
                <Icons.calendar className="text-brass size-5" />
              </CardHeader>
              <CardContent className="space-y-2">
                {history.length === 0 ? (
                  <p className="text-xs text-cream-faint">
                    Архивът се пълни от утрешния автоматичен дайджест нататък.
                  </p>
                ) : (
                  history.map((d) => (
                    <details
                      key={d.id}
                      className="rounded-md border border-line bg-surface-2/40 p-3"
                    >
                      <summary className="cursor-pointer text-sm text-cream capitalize">
                        {formatDate(d.digest_date)}
                        <span className="text-[11px] text-cream-faint ml-2">
                          {d.items.length} материала
                        </span>
                      </summary>
                      <p className="text-xs text-cream-muted mt-2 leading-relaxed">
                        {d.lead_md}
                      </p>
                      <ul className="mt-2 space-y-1">
                        {d.items.map((it) => (
                          <li key={it.url}>
                            <a
                              href={it.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs text-brass hover:underline"
                            >
                              {it.title_bg}
                              <Icons.external className="inline size-3 ml-1 align-[-1.5px]" />
                            </a>
                          </li>
                        ))}
                      </ul>
                    </details>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </section>
      )}
    </>
  );
}
