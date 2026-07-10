import Link from "next/link";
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
  ready:     { tone: "success", label: "готово" },
  running:   { tone: "brass",   label: "в процес" },
  queued:    { tone: "warning", label: "в опашка" },
  failed:    { tone: "danger",  label: "грешка" },
  cancelled: { tone: "neutral", label: "прекратено" },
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
    return { tone: "neutral", label: "прекъснато" } as const;
  }
  return STATUS_META[j.status];
}

function formatDuration(sec: number | null): string {
  if (!sec) return "·";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return m > 0 ? `${m}:${s.toString().padStart(2, "0")}` : `${s}с`;
}

function formatWhen(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("bg-BG", { dateStyle: "short", timeStyle: "short" });
}

export default async function StudioPage() {
  const [{ rows, total }, jobs] = await Promise.all([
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

  // Real catalog size for the "сред N продукта" copy (no literal).
  const catalogTotal = total || rows.length;

  // The "Последни рендирания" sub-card is server-rendered (it uses the
  // DeleteJobButton server action) and slotted into step 3 of the client flow.
  const recents = (
    <div className="card-varnish rounded-lg p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Icons.film className="size-4 text-cream-faint" />
          <span className="text-sm font-semibold text-cream">
            Последни рендирания
          </span>
        </div>
        <span className="text-xs text-cream-faint">
          <span className="tabular-nums">{jobs.length}</span> общо
        </span>
      </div>

      {jobs.length === 0 ? (
        <EmptyState
          icon={Icons.wand}
          title="Все още няма генерирани видеа"
          description={
            "Избери бутилка и стил по-горе, после натисни „Рендирай видеото“ — клиповете ще се появят тук."
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {jobs.map((j) => {
            const meta = jobMeta(j);
            return (
              <article
                key={j.id}
                className="flex gap-3 rounded-xl border border-line bg-surface-2 p-3"
              >
                <div className="relative grid h-[54px] w-[34px] shrink-0 place-items-center overflow-hidden rounded-md border border-line bg-ink-2">
                  {j.poster_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={j.poster_url}
                      alt=""
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Icons.image className="size-4 text-cream-faint" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="line-clamp-2 text-[12.5px] font-medium leading-snug text-cream">
                    {j.product_name ?? "(без име)"}
                  </h3>
                  <div className="mt-1 flex items-center gap-1.5 font-mono text-[10.5px] text-cream-faint">
                    <span className="tabular-nums">
                      {formatDuration(j.duration_sec)}
                    </span>
                    <span>·</span>
                    <span>{formatWhen(j.created_at)}</span>
                  </div>
                  <div className="mt-2">
                    <Badge tone={meta.tone}>
                      {meta.tone === "success" ? (
                        <Icons.check className="size-3" />
                      ) : null}
                      {meta.label}
                    </Badge>
                  </div>
                  {j.status === "ready" && j.video_url ? (
                    <div className="mt-2 flex flex-wrap items-center gap-3">
                      <Link
                        href={j.video_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-1.5 py-2.5 -mx-1.5 -my-2.5 text-[11px] text-brass hover:underline"
                      >
                        <Icons.playCircle className="size-3" />
                        Виж
                      </Link>
                      <a
                        href={j.video_url}
                        download
                        className="inline-flex items-center gap-1 px-1.5 py-2.5 -mx-1.5 -my-2.5 text-[11px] text-cream-muted hover:text-cream"
                      >
                        <Icons.download className="size-3" />
                        Свали
                      </a>
                      <DeleteJobButton jobId={j.id} />
                    </div>
                  ) : j.status === "failed" ? (
                    // error_message holds the raw (English) pipeline error —
                    // keep it in the DB, never in the UI.
                    <div className="mt-2 space-y-1">
                      <p className="flex items-center gap-1 text-[11px] text-danger">
                        <Icons.info className="size-3 shrink-0" />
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
      {/* Dev note (kept out of the UI): finished artifacts are uploaded to the
          Supabase Storage `studio` bucket by uploadStudioArtifacts, with
          /public/studio/jobs/<id>/ as the local fallback. */}
    </div>
  );

  return (
    <div className="space-y-8">
      {/* The whole search-forward flow (header + 3 steps + recents slot) lives
          inside the client component, which owns the real search/generate flow
          and the local bottle/style selection state. */}
      <VideoStudio
        products={products}
        catalogTotal={catalogTotal}
        jobsCount={jobs.length}
        recents={recents}
        // The render pipeline (Python + ffmpeg) can't run in a Vercel function.
        // It's available when running locally (operator's machine) OR when a
        // remote render worker is configured (STUDIO_WORKER_URL). Only when
        // neither holds does /api/studio/generate 501, so hide the action then.
        generateAvailable={!process.env.VERCEL || Boolean(process.env.STUDIO_WORKER_URL)}
      />
    </div>
  );
}
