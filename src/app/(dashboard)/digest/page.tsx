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
  "Социални мрежи и формати": "share",
};

export default async function DigestPage() {
  const digests = await getDigests(14);
  const latest: NewsDigest | undefined = digests[0];
  const history = digests.slice(1);

  // Reading time: a soft, honest estimate from the body we actually render.
  const readMinutes = latest
    ? Math.max(
        1,
        Math.round(
          (latest.lead_md.length +
            latest.items.reduce(
              (n, it) => n + it.title_bg.length + it.summary_bg.length,
              0,
            )) /
            900,
        ),
      )
    : 0;

  // The editor's note is the lead's opening sentence, not a fabricated quote.
  const editorNote = latest
    ? (latest.lead_md.split(/(?<=[.!?…])\s+/)[0] ?? latest.lead_md).trim()
    : "";

  return (
    <>
      <PageHeader
        eyebrow="Дайджест"
        title="Новини от бранша"
        description="Сутрешна селекция за Пламен: пазар на напитки, търговия и регулации, само това, което си струва."
        actions={<GenerateDigestButton />}
      />

      {!latest ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={Icons.newspaper}
              title="Все още няма дайджест"
              description="Натисни „Генерирай сега“ · агентът ще прегледа 7 източника и ще избере най-важното. Всяка сутрин в 08:00 това става автоматично."
            />
          </CardContent>
        </Card>
      ) : (
        <article className="read mx-auto w-full max-w-[680px]">
          {/* ── Masthead ──────────────────────────────────────────────── */}
          <p className="font-mono text-center text-[11px] font-semibold uppercase tracking-[0.32em] text-gold">
            Дайджест
          </p>
          <h2 className="display mt-3.5 text-center text-4xl font-bold leading-[1.04] tracking-tight text-cream sm:text-[46px]">
            Сутрешен преглед
          </h2>
          <div className="mt-3.5 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[13px] text-cream-muted">
            <span className="font-medium capitalize text-cream">
              {formatDate(latest.digest_date)}
            </span>
            <span className="text-line-strong">·</span>
            <span className="tabular-nums">
              {latest.items.length} от {latest.items_scanned} прегледани
            </span>
            <span className="text-line-strong">·</span>
            <span className="inline-flex items-center gap-1.5">
              <Icons.clock className="size-3.5 text-cream-faint" aria-hidden />
              <span className="tabular-nums">{readMinutes} мин четене</span>
            </span>
          </div>
          {/* brass rule: a 1px gold gradient hairline */}
          <div
            aria-hidden
            className="mt-5 h-px bg-gradient-to-r from-transparent via-brass/60 to-transparent"
          />

          {/* ── Lead with oxblood drop-cap ────────────────────────────── */}
          <p className="display mt-7 text-[19px] leading-[1.62] text-cream-muted [&::first-letter]:float-left [&::first-letter]:mr-3 [&::first-letter]:mt-1.5 [&::first-letter]:font-bold [&::first-letter]:text-[64px] [&::first-letter]:leading-[0.78] [&::first-letter]:text-brass">
            {latest.lead_md}
          </p>

          {/* ── Editorial sections, one per category that has items ───── */}
          {latest.items.length === 0 ? (
            <p className="mt-8 text-sm text-cream-faint">
              Няма избрани материали за деня.
            </p>
          ) : (
            DIGEST_CATEGORIES.filter((cat) =>
              latest.items.some((it) => it.category === cat),
            ).map((cat) => {
              const CatIcon = Icons[CATEGORY_ICON[cat] ?? "newspaper"];
              const items = latest.items.filter((it) => it.category === cat);
              return (
                <section key={cat} className="mt-9">
                  <div className="mb-2.5 flex items-center gap-3">
                    <span className="inline-flex items-center gap-2 whitespace-nowrap font-mono text-[10.5px] font-semibold uppercase tracking-[0.22em] text-gold">
                      <CatIcon className="size-3.5" aria-hidden />
                      {cat}
                    </span>
                    <span
                      aria-hidden
                      className="h-px flex-1 bg-gradient-to-r from-brass/50 to-transparent"
                    />
                  </div>

                  <ul className="mt-3 border-t border-line">
                    {items.map((it) => (
                      <li
                        key={it.url}
                        className="border-b border-line py-2.5"
                      >
                        <a
                          href={it.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group flex items-baseline gap-3"
                        >
                          <span
                            aria-hidden
                            className="mt-2 size-[5px] shrink-0 rounded-full bg-gold"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="text-sm leading-snug text-cream transition-colors group-hover:text-brass-glow">
                              {it.title_bg}
                            </span>
                            <span className="mt-1 block text-[13px] leading-relaxed text-cream-muted">
                              {it.summary_bg}
                            </span>
                            <span className="mt-1.5 flex items-center gap-1.5 font-mono text-[11px] text-cream-faint sm:hidden">
                              {it.source}
                              {it.published_at ? (
                                <span className="tabular-nums">
                                  {new Date(it.published_at).toLocaleDateString(
                                    "bg-BG",
                                    { day: "numeric", month: "short" },
                                  )}
                                </span>
                              ) : null}
                              {it.lang === "en" ? (
                                <span className="uppercase tracking-wider">
                                  EN
                                </span>
                              ) : null}
                              <Icons.external
                                className="size-3 text-cream-faint/70 transition-colors group-hover:text-brass"
                                aria-hidden
                              />
                            </span>
                          </span>
                          <span className="ml-auto hidden shrink-0 items-center gap-1.5 whitespace-nowrap pl-3 font-mono text-[11px] text-cream-faint sm:flex">
                            {it.source}
                            {it.published_at ? (
                              <span className="tabular-nums">
                                {new Date(it.published_at).toLocaleDateString(
                                  "bg-BG",
                                  { day: "numeric", month: "short" },
                                )}
                              </span>
                            ) : null}
                            {it.lang === "en" ? (
                              <span className="uppercase tracking-wider">
                                EN
                              </span>
                            ) : null}
                            <Icons.external
                              className="size-3 text-cream-faint/70 transition-colors group-hover:text-brass"
                              aria-hidden
                            />
                          </span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })
          )}

          {/* ── Editor's note: paper card, oxblood left rule ──────────── */}
          {editorNote ? (
            <aside className="mt-10 overflow-hidden rounded-2xl bg-cream px-7 py-6 shadow-lg">
              <div className="flex items-center gap-2 font-mono text-[10.5px] font-semibold uppercase tracking-[0.2em] text-brass-glow">
                <Icons.newspaper className="size-3.5" aria-hidden />
                Препоръка на редактора
              </div>
              <blockquote className="display mt-3 text-[21px] font-semibold leading-[1.5] text-ink">
                {editorNote}
              </blockquote>
              <p className="mt-3.5 font-mono text-xs text-white/45">
                · редакторска бележка за деня
              </p>
            </aside>
          ) : null}

          {/* ── Sources reviewed (quiet editorial appendix) ──────────── */}
          <section className="mt-9">
            <div className="mb-2.5 flex items-center gap-3">
              <span className="inline-flex items-center gap-2 whitespace-nowrap font-mono text-[10.5px] font-semibold uppercase tracking-[0.22em] text-gold">
                <Icons.globe className="size-3.5" aria-hidden />
                Прегледани източници
              </span>
              <span
                aria-hidden
                className="h-px flex-1 bg-gradient-to-r from-brass/50 to-transparent"
              />
            </div>
            <ul className="mt-3 border-t border-line">
              {FEEDS.map((feed) => {
                const stat = latest.sources.find((s) => s.id === feed.id);
                const failed = Boolean(stat?.error);
                return (
                  <li
                    key={feed.id}
                    className="flex items-center justify-between gap-2 border-b border-line py-2 text-sm"
                  >
                    <span className="min-w-0">
                      <span className="text-cream-muted">{feed.name}</span>
                      <span className="ml-2 font-mono text-[11px] uppercase tracking-wider text-cream-faint">
                        {feed.lang}
                      </span>
                    </span>
                    {failed ? (
                      <Badge tone="danger">грешка</Badge>
                    ) : (
                      <span className="shrink-0 font-mono text-xs tabular-nums text-cream-faint">
                        {stat?.fetched ?? 0} заглавия
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          {/* ── Archive (previous editions) ──────────────────────────── */}
          {history.length > 0 ? (
            <section className="mt-9">
              <div className="mb-2.5 flex items-center gap-3">
                <span className="inline-flex items-center gap-2 whitespace-nowrap font-mono text-[10.5px] font-semibold uppercase tracking-[0.22em] text-gold">
                  <Icons.calendar className="size-3.5" aria-hidden />
                  Предишни издания
                </span>
                <span
                  aria-hidden
                  className="h-px flex-1 bg-gradient-to-r from-brass/50 to-transparent"
                />
              </div>
              <div className="mt-3 space-y-2">
                {history.map((d) => (
                  <details
                    key={d.id}
                    className="rounded-md border border-line bg-surface-2/40 px-4 py-3"
                  >
                    <summary className="cursor-pointer text-sm capitalize text-cream-muted">
                      {formatDate(d.digest_date)}
                      <span className="ml-2 font-mono text-[11px] text-cream-faint">
                        {d.items.length} материала
                      </span>
                    </summary>
                    <p className="mt-2 text-[13px] leading-relaxed text-cream-muted">
                      {d.lead_md}
                    </p>
                    <ul className="mt-2 space-y-1">
                      {d.items.map((it) => (
                        <li key={it.url}>
                          <a
                            href={it.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-8 items-center text-xs text-brass hover:underline"
                          >
                            {it.title_bg}
                            <Icons.external className="ml-1 inline size-3 align-[-1.5px]" />
                          </a>
                        </li>
                      ))}
                    </ul>
                  </details>
                ))}
              </div>
            </section>
          ) : null}

          {/* ── Footer ───────────────────────────────────────────────── */}
          <div className="mt-10 text-center">
            <div
              aria-hidden
              className="mb-4 h-px bg-gradient-to-r from-transparent via-brass/60 to-transparent"
            />
            <span className="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-[0.12em] text-cream-faint">
              <Icons.clock className="size-3.5" aria-hidden />
              Следващ дайджест · утре 08:00
            </span>
          </div>
        </article>
      )}
    </>
  );
}
