import Link from "next/link";
import { Icons } from "@/components/ui/icons";
import { EmptyState } from "@/components/ui/empty";
import { StudioSurface } from "@/components/studio/studio-surface";
import { type StudioProduct } from "@/components/studio/video-studio";
import { DeleteJobButton } from "@/components/studio/delete-job-button";
import { getProducts } from "@/lib/products";
import { getStudioJobs, type StudioJob } from "@/lib/studio";
import { isLiveMode } from "@/lib/app-settings";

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
  const [{ rows, total }, jobs, liveMode] = await Promise.all([
    getProducts({ limit: 500 }),
    getStudioJobs(12),
    isLiveMode(),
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
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {jobs.map((j) => {
            const meta = jobMeta(j);
            const stale = meta.label === "прекъснато";
            const ready = j.status === "ready" && !!j.video_url;
            const failed = j.status === "failed";
            const inProgress =
              (j.status === "running" || j.status === "queued") && !stale;
            // Lead with the bottle the clip was generated from — it reads at a
            // glance, unlike a near-identical dark video frame. Fall back to the
            // video poster, then a placeholder.
            const bottle = j.product?.image ?? j.poster_url ?? null;
            return (
              <article
                key={j.id}
                className="group flex flex-col overflow-hidden rounded-xl border border-line bg-surface transition-colors hover:border-line-strong"
              >
                <div className="relative aspect-[4/5] overflow-hidden bg-gradient-to-b from-surface-2 to-surface-3">
                  {inProgress ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-cream-faint">
                      <Icons.loader className="size-6 animate-spin text-brass" />
                      <span className="font-mono text-[11px]">Генерира…</span>
                    </div>
                  ) : failed ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-danger/5 text-danger">
                      <Icons.info className="size-6" />
                      <span className="text-[11px] font-medium">Неуспешно</span>
                    </div>
                  ) : bottle ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={bottle}
                      alt={j.product_name ?? ""}
                      loading="lazy"
                      className="h-full w-full object-contain p-2.5"
                    />
                  ) : (
                    <div className="absolute inset-0 grid place-items-center">
                      <Icons.image className="size-6 text-cream-faint" />
                    </div>
                  )}

                  {/* Watch the generated clip — the poster is the play affordance. */}
                  {ready ? (
                    <Link
                      href={j.video_url ?? "#"}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Гледай видеото за ${j.product_name ?? "продукта"}`}
                      className="group/p absolute inset-0 grid place-items-center"
                    >
                      <span className="grid size-10 place-items-center rounded-full border border-white/70 bg-ink/40 text-white backdrop-blur-sm transition-transform group-hover/p:scale-105">
                        <Icons.play className="size-4" />
                      </span>
                    </Link>
                  ) : null}

                  {ready && j.duration_sec ? (
                    <span className="absolute bottom-1.5 left-1.5 rounded bg-ink/75 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-white tabular-nums">
                      {formatDuration(j.duration_sec)}
                    </span>
                  ) : null}

                  {inProgress || stale ? (
                    <span
                      className={`absolute right-1.5 top-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm ${stale ? "bg-ink/70" : "bg-warning/90"}`}
                    >
                      {stale ? "прекъснато" : "в процес"}
                    </span>
                  ) : null}
                </div>

                <div className="flex-1 px-2.5 pb-1 pt-2">
                  <h3 className="line-clamp-2 text-[12.5px] font-medium leading-snug text-cream">
                    {j.product_name ?? "(без име)"}
                  </h3>
                  <p className="mt-0.5 font-mono text-[10.5px] text-cream-faint tabular-nums">
                    {formatWhen(j.created_at)}
                  </p>
                </div>

                <div className="flex items-center gap-1 border-t border-line px-2 py-1">
                  {ready ? (
                    <a
                      href={j.video_url ?? "#"}
                      download
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-[12px] text-cream-muted transition-colors hover:bg-surface-2 hover:text-cream"
                    >
                      <Icons.download className="size-3.5" />
                      Свали
                    </a>
                  ) : failed ? (
                    <span className="px-1.5 text-[11px] text-cream-faint">
                      Пусни отново от горе
                    </span>
                  ) : (
                    <span className="px-1.5 text-[11px] text-cream-faint">
                      {inProgress ? "Малко търпение…" : ""}
                    </span>
                  )}
                  <span className="flex-1" />
                  <DeleteJobButton jobId={j.id} />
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
      {/* Студио surface: a Видео / Публикация toggle over the two generators.
          The video flow (header + 3 steps + recents slot) and the image-post
          composer each own their own state; only one is mounted at a time. */}
      <StudioSurface
        products={products}
        catalogTotal={catalogTotal}
        jobsCount={jobs.length}
        recents={recents}
        liveMode={liveMode}
        // The render pipeline (Python + ffmpeg) can't run in a Vercel function.
        // It's available when running locally (operator's machine) OR when a
        // remote render worker is configured (STUDIO_WORKER_URL). Only when
        // neither holds does /api/studio/generate 501, so hide the action then.
        generateAvailable={!process.env.VERCEL || Boolean(process.env.STUDIO_WORKER_URL)}
      />
    </div>
  );
}
