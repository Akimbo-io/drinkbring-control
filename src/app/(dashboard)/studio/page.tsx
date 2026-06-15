import Link from "next/link";
import { PageHeader } from "@/components/ui/sectiontitle";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { EmptyState } from "@/components/ui/empty";
import { VideoStudio, type StudioProduct } from "@/components/studio/video-studio";
import { DeleteJobButton } from "@/components/studio/delete-job-button";
import { getProducts } from "@/lib/products";
import { getStudioJobs, type StudioJob } from "@/lib/studio";

const STATUS_META: Record<
  StudioJob["status"],
  { tone: "success" | "brass" | "danger" | "neutral" | "warning"; label: string }
> = {
  ready:     { tone: "success", label: "Готово" },
  running:   { tone: "brass",   label: "Генерира се" },
  queued:    { tone: "warning", label: "В опашка" },
  failed:    { tone: "danger",  label: "Грешка" },
  cancelled: { tone: "neutral", label: "Прекратено" },
};

// A generation takes a few minutes; anything still "running"/"queued" after
// this long means the server died mid-job (the DB sweep may not have caught
// it yet) — show it as interrupted instead of an eternal "Генерира".
const STALE_AFTER_MS = 15 * 60 * 1000;

function jobMeta(j: StudioJob) {
  if (
    (j.status === "running" || j.status === "queued") &&
    Date.now() - new Date(j.created_at).getTime() > STALE_AFTER_MS
  ) {
    return { tone: "neutral", label: "Прекъснато" } as const;
  }
  return STATUS_META[j.status];
}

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

  // Default showcase: the priciest bottles with photos (collector tier looks
  // great on camera). The search box covers the rest of the 3,000+ catalog.
  const list = rows
    .filter((p) => p.image && p.price != null)
    .sort((a, b) => (b.price ?? 0) - (a.price ?? 0))
    .slice(0, 9);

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
        description="Потърси продукт от целия каталог (или избери от витрината) и създай разказно видео с глас, музика и субтитри на български. Готовите клипове са вертикални 9:16, готови за Reels, TikTok и Stories."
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
                  const meta = jobMeta(j);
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
                          <div className="mt-2 flex items-center gap-2 flex-wrap">
                            <Link
                              href={j.video_url}
                              target="_blank"
                              rel="noopener noreferrer"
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
                            <DeleteJobButton jobId={j.id} />
                          </div>
                        ) : j.status === "failed" ? (
                          // error_message holds the raw (English) pipeline
                          // error — keep it in the DB, never in the UI.
                          <div className="mt-1 space-y-1">
                            <p className="text-[11px] text-danger line-clamp-2">
                              Грешка при генерирането. Опитай отново.
                            </p>
                            <DeleteJobButton jobId={j.id} />
                          </div>
                        ) : (
                          <div className="mt-2">
                            <DeleteJobButton jobId={j.id} />
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
            {/* Dev note (kept out of the UI): finished artifacts are uploaded
                to the Supabase Storage `studio` bucket by uploadStudioArtifacts,
                with /public/studio/jobs/<id>/ as the local fallback. */}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
