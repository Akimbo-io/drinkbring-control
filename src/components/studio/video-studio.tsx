"use client";

import * as React from "react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";

export type StudioProduct = {
  sku: string | null;
  name: string;
  category: string | null;
  price: number | null;
  currency: string | null;
  image: string | null;
  /** Preloaded creative for this product, if one has been generated. */
  videoUrl?: string;
};

const STEPS = [
  "Изграждане на сценарий",
  "Генериране на кадри",
  "Запис на гласа",
  "Музика и монтаж",
  "Финален рендер",
];

function price(p: StudioProduct) {
  if (p.price == null) return "—";
  const c = p.currency === "EUR" ? "€" : (p.currency ?? "");
  return `${p.price.toFixed(2)} ${c}`.trim();
}

export function VideoStudio({ products }: { products: StudioProduct[] }) {
  const [active, setActive] = React.useState<StudioProduct | null>(null);
  const [phase, setPhase] = React.useState<"generating" | "ready">("generating");
  const [step, setStep] = React.useState(0);

  const start = React.useCallback((p: StudioProduct) => {
    setActive(p);
    setPhase("generating");
    setStep(0);
  }, []);

  const close = React.useCallback(() => setActive(null), []);

  // drive the fake generation pipeline, then reveal the preloaded creative
  React.useEffect(() => {
    if (!active || phase !== "generating") return;
    const url = active.videoUrl;
    const perStep = 850;
    const timers: ReturnType<typeof setTimeout>[] = [];
    STEPS.forEach((_, i) => {
      timers.push(setTimeout(() => setStep(i), i * perStep));
    });
    timers.push(
      setTimeout(() => setPhase(url ? "ready" : "ready"), STEPS.length * perStep + 400),
    );
    return () => timers.forEach(clearTimeout);
  }, [active, phase]);

  // close on Escape
  React.useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, close]);

  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {products.map((p) => (
          <div
            key={(p.sku ?? "") + p.name}
            className={cn(
              "group flex flex-col rounded-lg border border-line bg-surface/60 overflow-hidden",
              "transition-colors hover:border-line-strong",
            )}
          >
            <div className="relative aspect-[4/3] bg-ink-2 grid place-items-center overflow-hidden">
              {p.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={p.image}
                  alt=""
                  loading="lazy"
                  className="h-full w-full object-contain p-4"
                />
              ) : (
                <Icons.image className="size-8 text-cream-faint" />
              )}
              {p.videoUrl ? (
                <span className="absolute top-2 right-2">
                  <Badge tone="brass">видео готово</Badge>
                </span>
              ) : null}
            </div>
            <div className="flex flex-1 flex-col gap-3 p-4">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] uppercase tracking-wider text-cream-faint">
                  {p.category ?? "—"}
                </div>
                <div className="mt-1 font-medium text-cream leading-snug line-clamp-2">
                  {p.name}
                </div>
                <div className="mt-1 text-sm text-brass mono-num">{price(p)}</div>
              </div>
              <Button variant="primary" size="sm" onClick={() => start(p)} className="w-full">
                <Icons.wand />
                Генерирай видео
              </Button>
            </div>
          </div>
        ))}
      </div>

      {active ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-ink/80 backdrop-blur-sm p-4"
          onClick={close}
        >
          <div
            className="relative w-full max-w-sm rounded-xl border border-line-strong bg-ink-2 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-line px-4 h-12">
              <div className="flex items-center gap-2 text-sm text-cream">
                <Icons.wand className="size-4 text-brass" />
                <span className="truncate max-w-[18ch]">{active.name}</span>
              </div>
              <button
                onClick={close}
                className="text-cream-faint hover:text-cream transition-colors cursor-pointer"
                aria-label="Затвори"
              >
                <Icons.x className="size-4" />
              </button>
            </div>

            <div className="p-4">
              <div className="relative mx-auto aspect-[9/16] w-full max-w-[280px] rounded-lg overflow-hidden border border-line bg-ink">
                {phase === "ready" && active.videoUrl ? (
                  // eslint-disable-next-line jsx-a11y/media-has-caption
                  <video
                    src={active.videoUrl}
                    poster="/studio/yoichi-poster.jpg"
                    controls
                    autoPlay
                    playsInline
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <GeneratingView step={step} poster={active.image} />
                )}
              </div>

              <div className="mt-4">
                {phase === "ready" ? (
                  <div className="flex gap-2">
                    {active.videoUrl ? (
                      <a
                        href={active.videoUrl}
                        download
                        className={cn(
                          "inline-flex h-8 flex-1 items-center justify-center gap-2 rounded-md",
                          "bg-brass text-white text-xs font-medium hover:bg-brass-strong transition-colors",
                        )}
                      >
                        <Icons.download className="size-4" />
                        Изтегли
                      </a>
                    ) : null}
                    <Button
                      variant="secondary"
                      size="sm"
                      className="flex-1"
                      onClick={() => start(active)}
                    >
                      <Icons.refresh />
                      Отново
                    </Button>
                  </div>
                ) : (
                  <p className="text-center text-xs text-cream-faint">
                    Генерираме разказно видео за този продукт…
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function GeneratingView({ step, poster }: { step: number; poster: string | null }) {
  return (
    <div className="absolute inset-0">
      {poster ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={poster} alt="" className="h-full w-full object-contain opacity-20 blur-[1px]" />
      ) : null}
      <div className="absolute inset-0 bg-gradient-to-t from-ink via-ink/70 to-transparent" />
      {/* sweep shimmer */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -inset-y-10 -left-1/3 w-1/3 rotate-12 bg-gradient-to-r from-transparent via-brass/15 to-transparent animate-[sweep_1.6s_linear_infinite]" />
      </div>
      <div className="absolute inset-x-0 bottom-0 p-4 space-y-2">
        {STEPS.map((label, i) => {
          const done = i < step;
          const current = i === step;
          return (
            <div
              key={label}
              className={cn(
                "flex items-center gap-2 text-[11px] transition-colors",
                done && "text-cream-muted",
                current && "text-cream",
                !done && !current && "text-cream-faint/50",
              )}
            >
              <span className="grid size-4 place-items-center">
                {done ? (
                  <Icons.check className="size-3.5 text-brass" />
                ) : current ? (
                  <Icons.loader className="size-3.5 animate-spin text-brass" />
                ) : (
                  <span className="size-1.5 rounded-full bg-current" />
                )}
              </span>
              {label}
            </div>
          );
        })}
      </div>
    </div>
  );
}
