import Link from "next/link";
import { PageHeader, SectionLabel } from "@/components/ui/sectiontitle";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { EmptyState } from "@/components/ui/empty";
import { VideoStudio, type StudioProduct } from "@/components/studio/video-studio";
import { getProducts } from "@/lib/products";
import { getStudioJobs, type StudioJob } from "@/lib/studio";

const JP_RE = /японск|taketsuru|yoichi|akashi|enso|nikka|hibiki|suntory|toki|hakushu|japanese|саке|sake/i;

const STATUS_META: Record<
  StudioJob["status"],
  { tone: "success" | "brass" | "danger" | "neutral" | "warning"; label: string }
> = {
  ready:     { tone: "success", label: "Готово" },
  running:   { tone: "brass",   label: "Генерира" },
  queued:    { tone: "warning", label: "В опашка" },
  failed:    { tone: "danger",  label: "Грешка" },
  cancelled: { tone: "neutral", label: "Прекратено" },
};

function formatDuration(sec: number | null): string {
  if (!sec) return "—";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return m > 0 ? `${m}:${s.toString().padStart(2, "0")}` : `${s}с`;
}

function formatWhen(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("bg-BG", { dateStyle: "short", timeStyle: "short" });
}

export default async function StudioPage() {
  const [{ rows }, jobs] = await Promise.all([
    getProducts({ limit: 500 }),
    getStudioJobs(12),
  ]);

  const japanese = rows.filter(
    (p) => JP_RE.test(p.category ?? "") || JP_RE.test(p.name),
  );
  const list = (japanese.length ? japanese : rows).slice(0, 9);

  // Put a real whisky story product first if present.
  list.sort((a, b) => {
    const aw = /taketsuru|yoichi/i.test(a.name) ? 0 : 1;
    const bw = /taketsuru|yoichi/i.test(b.name) ? 0 : 1;
    return aw - bw;
  });

  const products: StudioProduct[] = list.map((p) => ({
    sku: p.sku,
    name: p.name,
    category: p.category,
    brand_name: p.brand_name,
    description: p.description,
    price: p.price,
    currency: p.currency,
    image: p.image,
    url: p.url,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Видео студио"
        title="Генерирай видео за продукт"
        description="Избери продукт и създай разказно видео с глас, музика и субтитри на български. Готовите клипове са вертикални 9:16, готови за Reels, TikTok и Stories."
      />
      <VideoStudio products={products} />

      <section>
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Моите видеа</CardTitle>
              <CardDescription>
                Последно генерирани клипове, с линк към mp4 и постер.
              </CardDescription>
            </div>
            <Icons.playCircle className="text-brass size-5" />
          </CardHeader>
          <CardContent>
            {jobs.length === 0 ? (
              <EmptyState
                icon={Icons.wand}
                title="Все още няма генерирани видеа"
                description={"Натисни „Генерирай видео“ върху някой продукт по-горе — клиповете ще се появят тук."}
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {jobs.map((j) => {
                  const meta = STATUS_META[j.status];
                  return (
                    <article
                      key={j.id}
                      className="flex gap-3 rounded-md border border-line bg-surface/40 p-3 hover:bg-surface-2/60 transition-colors"
                    >
                      <div className="relative size-16 shrink-0 overflow-hidden rounded-md border border-line bg-ink-2 grid place-items-center">
                        {j.poster_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={j.poster_url}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <Icons.image className="size-5 text-cream-faint" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <Badge tone={meta.tone}>{meta.label}</Badge>
                          <span className="text-[10px] text-cream-faint shrink-0">
                            {formatWhen(j.created_at)}
                          </span>
                        </div>
                        <h3 className="mt-1 text-sm text-cream font-medium line-clamp-2">
                          {j.product_name ?? "(без име)"}
                        </h3>
                        <div className="mt-1 flex items-center gap-3 text-[11px] text-cream-faint">
                          <span>{j.beats} кадъра</span>
                          <span>·</span>
                          <span className="mono-num">{formatDuration(j.duration_sec)}</span>
                        </div>
                        {j.status === "ready" && j.video_url ? (
                          <div className="mt-2 flex items-center gap-2">
                            <Link
                              href={j.video_url}
                              target="_blank"
                              className="inline-flex items-center gap-1 text-[11px] text-brass hover:underline"
                            >
                              <Icons.playCircle className="size-3" />
                              Виж
                            </Link>
                            <a
                              href={j.video_url}
                              download
                              className="inline-flex items-center gap-1 text-[11px] text-cream-muted hover:text-cream"
                            >
                              <Icons.download className="size-3" />
                              Свали
                            </a>
                          </div>
                        ) : j.status === "failed" && j.error_message ? (
                          <p className="mt-1 text-[11px] text-danger line-clamp-2">
                            {j.error_message}
                          </p>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
            {jobs.length > 0 ? (
              <SectionLabel className="mt-4">
                Файловете живеят локално в /public/studio/jobs — за продукция местим в Supabase Storage.
              </SectionLabel>
            ) : null}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
