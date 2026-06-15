"use client";

import * as React from "react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { useDialogA11y } from "@/components/ui/use-dialog-a11y";

export type StudioProduct = {
  sku: string | null;
  name: string;
  category: string | null;
  brand_name?: string | null;
  description?: string | null;
  price: number | null;
  currency: string | null;
  image: string | null;
  url?: string | null;
  /** Set once a creative has been generated this session. */
  videoUrl?: string;
};

const STEPS = [
  "Изграждане на сценарий",
  "Генериране на кадри",
  "Запис на гласа",
  "Музика и монтаж",
  "Финална обработка",
];

// pipeline step name -> UI step index
const STEP_INDEX: Record<string, number> = {
  script: 0,
  images: 1,
  voice: 2,
  assemble: 3,
  captions: 4,
};

type Phase = "generating" | "ready" | "error";

function price(p: StudioProduct) {
  if (p.price == null) return "—";
  const c = p.currency === "EUR" ? "€" : (p.currency ?? "");
  return `${p.price.toFixed(2)} ${c}`.trim();
}

function productKey(p: StudioProduct) {
  return p.url ?? (p.sku ?? "") + p.name;
}

export function VideoStudio({ products }: { products: StudioProduct[] }) {
  const [active, setActive] = React.useState<StudioProduct | null>(null);
  const [phase, setPhase] = React.useState<Phase>("generating");
  const [step, setStep] = React.useState(0);
  const [detail, setDetail] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [videoUrl, setVideoUrl] = React.useState<string | null>(null);
  const [results, setResults] = React.useState<Record<string, string>>({});
  // Search over the FULL catalog (3,000+), not just the featured few below.
  const [query, setQuery] = React.useState("");
  const [searchResults, setSearchResults] = React.useState<StudioProduct[] | null>(null);
  const [searching, setSearching] = React.useState(false);
  const searchSeq = React.useRef(0);
  const abortRef = React.useRef<AbortController | null>(null);
  // Guards against re-entrant launches (StrictMode double-invoke, rapid clicks):
  // one in-flight generation at a time, else two jobs race the same API key.
  const inFlightRef = React.useRef(false);

  const close = React.useCallback(() => {
    // Closing mid-generation aborts a paid multi-minute job — never do it
    // silently (Escape / backdrop click / X all land here).
    if (phase === "generating" && inFlightRef.current) {
      if (!window.confirm("Видеото още се прави. Спиране на генерирането?")) return;
    }
    abortRef.current?.abort();
    abortRef.current = null;
    inFlightRef.current = false;
    setActive(null);
  }, [phase]);

  // Open the player for an already generated video — no new (paid) job.
  const view = React.useCallback((p: StudioProduct, url: string) => {
    setActive(p);
    setPhase("ready");
    setStep(0);
    setDetail(null);
    setError(null);
    setVideoUrl(url);
  }, []);

  const start = React.useCallback(async (p: StudioProduct) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setActive(p);
    setPhase("generating");
    setStep(0);
    setDetail(null);
    setError(null);
    setVideoUrl(null);

    try {
      const res = await fetch("/api/studio/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ product: p, beats: 6 }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        throw new Error("bad response");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          let ev: Record<string, unknown>;
          try {
            ev = JSON.parse(line);
          } catch {
            continue;
          }
          handleEvent(ev, p);
        }
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        // The raw error is an English dev string (network/HTTP) — the user
        // only ever sees plain Bulgarian.
        setPhase("error");
        setError("Грешка при генерирането. Опитай отново.");
      }
    } finally {
      inFlightRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-generating when a video already exists costs money and minutes —
  // always ask first.
  const regenerate = React.useCallback(
    (p: StudioProduct) => {
      if (window.confirm("Ще създадем ново видео. Отнема няколко минути. Продължи?")) {
        void start(p);
      }
    },
    [start],
  );

  const handleEvent = React.useCallback((ev: Record<string, unknown>, p: StudioProduct) => {
    const type = ev.event as string;
    if (type === "step") {
      const idx = STEP_INDEX[ev.step as string];
      if (idx != null) setStep(idx);
      if (ev.step === "images" && ev.status === "start") setDetail(null);
    } else if (type === "progress") {
      if (ev.step === "images") setDetail(`Кадри ${ev.done}/${ev.total}`);
      if (ev.step === "voice") setDetail(`Глас ${ev.done}/${ev.total}`);
    } else if (type === "done") {
      const url = ev.video as string;
      setVideoUrl(url);
      setPhase("ready");
      setResults((r) => ({ ...r, [productKey(p)]: url }));
    } else if (type === "stored") {
      // Durable Supabase Storage URL replaces the local path once uploaded.
      const url = ev.video as string | null;
      if (url) {
        setVideoUrl(url);
        setResults((r) => ({ ...r, [productKey(p)]: url }));
      }
    } else if (type === "error") {
      // ev.message is the raw English pipeline error — don't surface it.
      setPhase("error");
      setError("Грешка при генерирането. Опитай отново.");
    }
  }, []);

  // Dialog accessibility for the generation/player overlay. Escape lands in
  // close(), which still raises the "Спиране на генерирането?" confirm while
  // a paid job is running — the confirm flow is not bypassed.
  const dialogTitleId = React.useId();
  const { panelRef, panelProps } = useDialogA11y({
    onClose: close,
    titleId: dialogTitleId,
    enabled: Boolean(active),
  });

  const onQueryChange = React.useCallback((v: string) => {
    setQuery(v);
    if (v.trim().length < 2) {
      setSearchResults(null);
      setSearching(false);
    } else {
      setSearching(true);
    }
  }, []);

  // Debounced catalog search; sequence counter drops stale responses.
  React.useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    const seq = ++searchSeq.current;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/products/search?q=${encodeURIComponent(q)}`);
        const data = (await res.json()) as { products?: StudioProduct[] };
        if (searchSeq.current === seq) setSearchResults(data.products ?? []);
      } catch {
        if (searchSeq.current === seq) setSearchResults([]);
      } finally {
        if (searchSeq.current === seq) setSearching(false);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  const shown = searchResults ?? products;

  return (
    <>
      <div className="relative max-w-md">
        <Icons.search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-cream-faint" />
        <input
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Търси в целия каталог — име, SKU или бранд…"
          aria-label="Търсене в каталога"
          className="w-full rounded-md border border-line bg-surface/40 pl-9 pr-9 py-2 text-sm text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60"
        />
        {searching ? (
          <Icons.loader className="absolute right-3 top-1/2 -translate-y-1/2 size-4 text-brass animate-spin" />
        ) : query ? (
          <button
            onClick={() => onQueryChange("")}
            aria-label="Изчисти търсенето"
            className="absolute right-3 top-1/2 -translate-y-1/2 text-cream-faint hover:text-cream cursor-pointer"
          >
            <Icons.x className="size-4" />
          </button>
        ) : null}
      </div>

      {searchResults !== null && searchResults.length === 0 && !searching ? (
        <p className="text-xs text-cream-faint">
          Нищо не е намерено за „{query.trim()}“ — пробвай с част от името или бранда.
        </p>
      ) : null}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {shown.map((p) => {
          const ready = results[productKey(p)];
          return (
            <div
              key={productKey(p)}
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
                {ready ? (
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
                {ready ? (
                  <div className="flex gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => view(p, ready)}
                      className="flex-1"
                    >
                      <Icons.playCircle />
                      Виж видеото
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => regenerate(p)}
                      className="flex-1"
                    >
                      <Icons.refresh />
                      Генерирай ново
                    </Button>
                  </div>
                ) : (
                  <Button variant="primary" size="sm" onClick={() => start(p)} className="w-full">
                    <Icons.wand />
                    Генерирай видео
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {active ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-ink/80 backdrop-blur-sm p-4"
          onClick={close}
        >
          <div
            ref={panelRef}
            {...panelProps}
            className="relative w-full max-w-sm rounded-xl border border-line-strong bg-ink-2 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-line px-4 h-12">
              <div className="flex items-center gap-2 text-sm text-cream">
                <Icons.wand className="size-4 text-brass" />
                <h2
                  id={dialogTitleId}
                  className="truncate max-w-[18ch] text-sm font-normal"
                  title={active.name}
                >
                  {active.name}
                </h2>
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
                {phase === "ready" && videoUrl ? (
                  <video
                    src={videoUrl}
                    controls
                    autoPlay
                    playsInline
                    className="h-full w-full object-cover"
                  />
                ) : phase === "error" ? (
                  <ErrorView poster={active.image} message={error} />
                ) : (
                  <GeneratingView step={step} detail={detail} poster={active.image} />
                )}
              </div>

              <div className="mt-4">
                {phase === "ready" ? (
                  <div className="flex gap-2">
                    {videoUrl ? (
                      <a
                        href={videoUrl}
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
                    <Button variant="secondary" size="sm" className="flex-1" onClick={() => regenerate(active)}>
                      <Icons.refresh />
                      Отново
                    </Button>
                  </div>
                ) : phase === "error" ? (
                  <Button variant="secondary" size="sm" className="w-full" onClick={() => start(active)}>
                    <Icons.refresh />
                    Опитай пак
                  </Button>
                ) : (
                  <p className="text-center text-xs text-cream-faint">
                    Генерираме разказно видео за този продукт…
                    <br />
                    Това отнема няколко минути.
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

function GeneratingView({
  step,
  detail,
  poster,
}: {
  step: number;
  detail: string | null;
  poster: string | null;
}) {
  return (
    <div className="absolute inset-0">
      {poster ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={poster} alt="" className="h-full w-full object-contain opacity-20 blur-[1px]" />
      ) : null}
      <div className="absolute inset-0 bg-gradient-to-t from-ink via-ink/70 to-transparent" />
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
              <span className="flex-1">{label}</span>
              {current && detail ? <span className="text-cream-faint">{detail}</span> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ErrorView({ poster, message }: { poster: string | null; message: string | null }) {
  return (
    <div className="absolute inset-0">
      {poster ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={poster} alt="" className="h-full w-full object-contain opacity-10 blur-[1px]" />
      ) : null}
      <div className="absolute inset-0 grid place-items-center p-6 text-center">
        <div role="alert" className="space-y-2">
          <Icons.x className="mx-auto size-8 text-red-400" />
          <p className="text-sm text-cream">Генерирането се провали</p>
          {message ? <p className="text-[11px] text-cream-faint break-words">{message}</p> : null}
        </div>
      </div>
    </div>
  );
}
