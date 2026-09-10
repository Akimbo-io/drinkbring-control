"use client";

import * as React from "react";
import { cn } from "@/lib/cn";
import { eur } from "@/lib/format";
import { productInitials, productTint } from "@/lib/product-thumb";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { useDialogA11y } from "@/components/ui/use-dialog-a11y";
import {
  STUDIO_STYLES,
  STUDIO_DURATIONS,
  DEFAULT_DURATION,
  DEFAULT_STYLE_ID,
  type StudioStyle,
  type StudioDuration,
  STUDIO_STYLES_ENABLED,
} from "@/lib/studio-styles";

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
  /** Optional bottle volume label (e.g. "0.7л") when known. */
  volume?: string | null;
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

// Target length (seconds) is a REAL input now (see src/lib/studio-styles.ts): it
// reaches the pipeline and sizes the narration + beat count so the clip actually
// runs about this long. The UI just sends `seconds`; the route derives the beats.
type Duration = StudioDuration;

type Phase = "generating" | "ready" | "error" | "preview";

function productKey(p: StudioProduct) {
  return p.url ?? (p.sku ?? "") + p.name;
}

export function VideoStudio({
  products,
  catalogTotal,
  jobsCount,
  recents,
  generateAvailable = true,
  liveMode = false,
}: {
  products: StudioProduct[];
  catalogTotal: number;
  jobsCount: number;
  /** Server-rendered "Последни рендирания" sub-card, slotted inside step 3. */
  recents: React.ReactNode;
  /** False in the cloud, where the render pipeline is not bundled (route 501s). */
  generateAvailable?: boolean;
  /** Master live/training switch — hides the "training mode" note when live. */
  liveMode?: boolean;
}) {
  const [active, setActive] = React.useState<StudioProduct | null>(null);
  const [phase, setPhase] = React.useState<Phase>("generating");
  const [step, setStep] = React.useState(0);
  const [detail, setDetail] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [videoUrl, setVideoUrl] = React.useState<string | null>(null);
  const [results, setResults] = React.useState<Record<string, string>>({});

  // Picking a bottle is now decoupled from generating: selecting a .pcard sets
  // selectedProduct (no paid job), which drives the rail, step hints, the
  // selected-card ring and the step-3 preview. The modal is only opened by the
  // explicit Рендирай / Преглед CTAs.
  const [selectedProduct, setSelectedProduct] =
    React.useState<StudioProduct | null>(null);
  // Two vetted treatments: the flagship "История на марката" film and the fast
  // "Свежо" social cut (captions, music, no narrator). The other styles stay
  // renderable by id but are not offered.
  const [styleId, setStyleId] = React.useState<string>(DEFAULT_STYLE_ID);
  const selectedStyle: StudioStyle =
    STUDIO_STYLES.find((s) => s.id === styleId) ?? STUDIO_STYLES[0];
  const enabledStyles = STUDIO_STYLES.filter((s) =>
    (STUDIO_STYLES_ENABLED as readonly string[]).includes(s.id),
  );
  const [duration, setDuration] = React.useState<Duration>(DEFAULT_DURATION);
  // Музика + Воден знак are COSMETIC / local-only: the generate route accepts
  // only { product, beats }, so these toggles do NOT change the output and are
  // NOT sent in the POST body. They exist for mockup fidelity, labelled "скоро".
  const [music, setMusic] = React.useState(false);
  const [watermark, setWatermark] = React.useState(true);

  // Search over the FULL catalog (3,000+), not just the featured few below.
  const [query, setQuery] = React.useState("");
  const [searchResults, setSearchResults] = React.useState<
    StudioProduct[] | null
  >(null);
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

  // Open the modal in a non-paid preview state (the static 9:16 mock frame),
  // used by the step-3 "Преглед" button. No pipeline call is made.
  const preview = React.useCallback((p: StudioProduct) => {
    setActive(p);
    setPhase("preview");
    setStep(0);
    setDetail(null);
    setError(null);
    setVideoUrl(null);
  }, []);

  const start = React.useCallback(
    async (p: StudioProduct, seconds: Duration, styleId: string) => {
      // Single choke point for every render entry (main button, preview-modal
      // Рендирай, error-phase retry): in the cloud the pipeline cannot run, so
      // show the honest notice instead of POSTing into a guaranteed 501.
      if (!generateAvailable) {
        setActive(p);
        setPhase("error");
        setError("Видео генерирането работи само локално, на машината на оператора.");
        return;
      }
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
          // product + seconds + style reach the pipeline: the route derives the
          // beat count from seconds and the pipeline sizes narration to it, so the
          // clip runs about `seconds` long. The style changes the image grade and
          // story structure (pipeline/styles.json). Music/watermark are cosmetic.
          body: JSON.stringify({ product: p, seconds, style: styleId }),
          signal: ctrl.signal,
        });
        // Out of credits: show the (Bulgarian) reason, not the generic error.
        if (res.status === 402) {
          const data = (await res.json().catch(() => ({}))) as { message?: string };
          setPhase("error");
          setError(data.message ?? "Недостатъчно средства. Захрани от „Баланс“.");
          return;
        }
        // Not implemented in the cloud: the render pipeline runs only on the
        // operator's machine. Show the route's honest message — no "try again",
        // which would never succeed here.
        if (res.status === 501) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          setPhase("error");
          setError(
            data.error ??
              "Видео генерирането работи само локално, на машината на оператора.",
          );
          return;
        }
        // Remote render (production): the route returns 202 JSON and the render
        // happens on the worker. Poll studio_jobs for progress + the final video
        // instead of reading a live stream (the render outlives a Vercel request).
        const contentType = res.headers.get("content-type") ?? "";
        if (res.status === 202 || contentType.includes("application/json")) {
          const data = (await res.json().catch(() => ({}))) as {
            event?: string;
            job?: string;
            error?: string;
          };
          if (res.status === 202 && data.event === "remote" && data.job) {
            const job = data.job;
            const signal = ctrl.signal;
            for (;;) {
              await new Promise((r) => setTimeout(r, 3000));
              if (signal.aborted) return;
              let s: {
                status?: string;
                progress?: Record<string, unknown> | null;
                video_url?: string | null;
                poster_url?: string | null;
                error_message?: string | null;
              };
              try {
                const sr = await fetch(
                  `/api/studio/status?job=${encodeURIComponent(job)}`,
                  { signal },
                );
                if (!sr.ok) continue; // transient; keep polling
                s = await sr.json();
              } catch {
                if (signal.aborted) return;
                continue;
              }
              // The worker mirrors the pipeline's own step/progress events into
              // studio_jobs.progress, so feed them through the same handler.
              if (s.progress) handleEvent(s.progress, p);
              if (s.status === "ready" && s.video_url) {
                handleEvent(
                  { event: "done", video: s.video_url, poster: s.poster_url },
                  p,
                );
                return;
              }
              if (s.status === "failed") {
                setPhase("error");
                setError(s.error_message ?? "Грешка при генерирането. Опитай отново.");
                return;
              }
              if (s.status === "cancelled") return;
            }
          }
          // Any other JSON (e.g. 502 worker unavailable).
          setPhase("error");
          setError(data.error ?? "Грешка при генерирането. Опитай отново.");
          return;
        }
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
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Re-generating when a video already exists costs money and minutes —
  // always ask first.
  const regenerate = React.useCallback(
    (p: StudioProduct) => {
      if (
        window.confirm("Ще създадем ново видео. Отнема няколко минути. Продължи?")
      ) {
        void start(p, duration, selectedStyle.id);
      }
    },
    [start, duration, selectedStyle],
  );

  const handleEvent = React.useCallback(
    (ev: Record<string, unknown>, p: StudioProduct) => {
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
    },
    [],
  );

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
        const res = await fetch(
          `/api/products/search?q=${encodeURIComponent(q)}`,
        );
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
  const selectedKey = selectedProduct ? productKey(selectedProduct) : null;
  const isFiltered = searchResults !== null;
  const hasBottle = selectedProduct != null;
  const canRender = hasBottle && !inFlightRef.current && generateAvailable;

  const scrollToRecents = React.useCallback(() => {
    document
      .getElementById("studio-recents")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  return (
    <>
      {/* page header lives in the server page; this client owns both steps */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-brass">
            Студио
          </p>
          <h1 className="display mt-1 text-3xl font-medium leading-[1.05] text-cream">
            Създай видео
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-cream-muted">
            Избери бутилка и готово. Разказно видео за Reels и TikTok,{" "}
            <b className="font-semibold text-cream">9:16</b>.
          </p>
        </div>
        <Button variant="secondary" onClick={scrollToRecents}>
          <Icons.film />
          Моите видеа (<span className="tabular-nums">{jobsCount}</span>)
        </Button>
      </div>

      {/* ── STEP 1 · Избери бутилка ───────────────────────────────────────── */}
      <section
        className="relative space-y-4 sm:pl-11"
        aria-labelledby="studio-step-1"
      >
        {/* vertical connector line tying the rail together (sm+) */}
        <span
          aria-hidden
          className="absolute left-[14px] top-9 -bottom-7 hidden w-0.5 bg-line sm:block"
        />
        <StepHead
          id="studio-step-1"
          done={hasBottle}
          n={1}
          title="Избери бутилка"
          hint={
            selectedProduct
              ? `${selectedProduct.name} е избрана`
              : "потърси или избери от витрината"
          }
        />

        {/* big search */}
        <div className="flex items-center gap-3 rounded-xl border border-line-strong bg-surface-2 px-4 py-3 shadow-sm focus-within:border-brass">
          <Icons.search className="size-[18px] shrink-0 text-cream-faint" />
          <label htmlFor="studio-q" className="sr-only">
            Търси сред {catalogTotal.toLocaleString("bg-BG")} продукта
          </label>
          <input
            id="studio-q"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={`Търси сред ${catalogTotal.toLocaleString("bg-BG")} продукта…`}
            className="w-full bg-transparent text-[15px] text-cream placeholder:text-cream-faint focus:outline-none"
          />
          {searching ? (
            <Icons.loader className="size-4 shrink-0 animate-spin text-brass" />
          ) : query ? (
            <button
              onClick={() => onQueryChange("")}
              aria-label="Изчисти търсенето"
              className="grid size-9 shrink-0 cursor-pointer place-items-center text-cream-faint transition-colors hover:text-cream"
            >
              <Icons.x className="size-4" />
            </button>
          ) : (
            <span className="rounded-md border border-line bg-surface-3 px-1.5 py-0.5 font-mono text-[11px] text-cream-faint">
              ↵
            </span>
          )}
        </div>

        {searchResults !== null && searchResults.length === 0 && !searching ? (
          <p className="text-xs text-cream-faint">
            Нищо не е намерено за „{query.trim()}“ · пробвай с част от името или
            бранда.
          </p>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((p) => {
            const ready = results[productKey(p)];
            const selected = selectedKey === productKey(p);
            return (
              <div
                key={productKey(p)}
                className={cn(
                  "relative flex flex-col gap-3 rounded-lg border bg-surface p-3.5 shadow-sm transition-colors",
                  selected
                    ? "border-brass bg-surface-3 ring-2 ring-brass/40"
                    : "border-line hover:border-line-strong",
                )}
              >
                {selected ? (
                  <span className="absolute -top-2 right-3 z-10 inline-flex items-center gap-1 rounded-full bg-brass px-2.5 py-0.5 text-[11px] font-medium text-white shadow-sm">
                    <Icons.check className="size-3" />
                    Избрана
                  </span>
                ) : null}
                <div className="flex items-center gap-3">
                  <span
                    aria-hidden
                    className="grid size-[46px] shrink-0 place-items-center overflow-hidden rounded-[10px]"
                    style={{ background: productTint(p.name) }}
                  >
                    {p.image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={p.image}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="display text-base font-semibold tracking-wide text-white">
                        {productInitials(p.name)}
                      </span>
                    )}
                  </span>
                  <div className="min-w-0">
                    <div className="line-clamp-2 text-sm font-medium leading-snug text-cream">
                      {p.name}
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-cream-faint">
                      {p.category ?? "·"}
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
                  <span className="text-[14.5px] font-semibold tabular-nums text-cream">
                    {eur(p.price)}
                  </span>
                  <div className="flex items-center gap-2">
                    {ready ? (
                      <Badge tone="brass">видео готово</Badge>
                    ) : null}
                    <button
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setSelectedProduct(p)}
                      className={cn(
                        "inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12.5px] font-semibold transition-colors",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-ink",
                        selected
                          ? "border-brass bg-brass text-white"
                          : "border-line-strong bg-surface-2 text-cream-muted hover:border-cream-faint hover:bg-surface-3",
                      )}
                    >
                      {selected ? (
                        <>
                          <Icons.check className="size-3.5" />
                          Избрана
                        </>
                      ) : (
                        "Избери"
                      )}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <p className="text-xs text-cream-faint">
          {isFiltered ? (
            <>
              Показваме{" "}
              <span className="tabular-nums">{shown.length}</span>{" "}
              {shown.length === 1 ? "резултат" : "резултата"} за „{query.trim()}“
              {" · "}сред{" "}
              <span className="tabular-nums">
                {catalogTotal.toLocaleString("bg-BG")}
              </span>{" "}
              продукта
            </>
          ) : (
            <>
              Витрина с най-ценните бутилки · търси сред{" "}
              <span className="tabular-nums">
                {catalogTotal.toLocaleString("bg-BG")}
              </span>{" "}
              продукта
            </>
          )}
        </p>
      </section>

      {/* ── STEP 2 · Преглед и рендиране ──────────────────────────────────── */}
      <section
        className="relative space-y-4 sm:pl-11"
        aria-labelledby="studio-step-2"
      >
        <StepHead
          id="studio-step-2"
          done={false}
          n={2}
          title="Преглед и рендиране"
          last
        />

        <div className="card-varnish rounded-lg p-5">
          <div className="grid items-start gap-6 lg:grid-cols-[auto_1fr]">
            {/* 9:16 phone preview frame */}
            <PreviewFrame
              product={selectedProduct}
              style={selectedStyle}
              duration={duration}
              onPlay={() => selectedProduct && preview(selectedProduct)}
            />

            {/* settings + cta */}
            <div className="min-w-0">
              <div className="flex flex-col">
                <SettingRow
                  label="Стил"
                  sub={selectedStyle.description}
                  first
                >
                  <div
                    role="group"
                    aria-label="Стил"
                    className="inline-flex gap-0.5 rounded-lg border border-line bg-surface p-0.5"
                  >
                    {enabledStyles.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        aria-pressed={styleId === st.id}
                        onClick={() => setStyleId(st.id)}
                        className={cn(
                          "min-h-[36px] cursor-pointer rounded-md px-3 py-1.5 text-[12.5px] font-semibold transition-colors",
                          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
                          styleId === st.id
                            ? "bg-cream text-white"
                            : "text-cream-muted hover:text-cream",
                        )}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                </SettingRow>

                <SettingRow
                  label="Продължителност"
                  sub="По-кратко се рендира по-бързо."
                >
                  <div
                    role="group"
                    aria-label="Продължителност"
                    className="inline-flex gap-0.5 rounded-lg border border-line bg-surface p-0.5"
                  >
                    {STUDIO_DURATIONS.map((d) => (
                      <button
                        key={d}
                        type="button"
                        aria-pressed={duration === d}
                        onClick={() => setDuration(d)}
                        className={cn(
                          "min-h-[36px] cursor-pointer rounded-md px-3 py-1.5 text-[12.5px] font-semibold transition-colors",
                          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
                          duration === d
                            ? "bg-cream text-white"
                            : "text-cream-muted hover:text-cream",
                        )}
                      >
                        <span className="tabular-nums">{d}</span>с
                      </button>
                    ))}
                  </div>
                </SettingRow>

                <SettingRow
                  icon={<Icons.music className="size-4 text-cream-faint" />}
                  label="Музика"
                  sub="Лек фонов трак · скоро."
                >
                  <ToggleSwitch
                    on={music}
                    onChange={setMusic}
                    label={music ? "Музика включена" : "Музика изключена"}
                  />
                </SettingRow>

                <SettingRow
                  icon={<Icons.stamp className="size-4 text-cream-faint" />}
                  label="Воден знак"
                  sub="Логото DrinkBring долу вдясно · скоро."
                >
                  <ToggleSwitch
                    on={watermark}
                    onChange={setWatermark}
                    label={watermark ? "Воден знак включен" : "Воден знак изключен"}
                  />
                </SettingRow>
              </div>

              {/* live render summary */}
              <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-line bg-surface-2 px-3.5 py-3">
                <Icons.wand className="mt-px size-4 shrink-0 text-gold" />
                <p className="text-[12.5px] leading-relaxed text-cream-muted">
                  {selectedProduct ? (
                    <>
                      <b className="font-semibold text-cream">
                        {selectedProduct.name}
                      </b>{" "}
                      ·{" "}
                      <span className="tabular-nums">{duration}</span>с видео
                    </>
                  ) : (
                    "Избери бутилка по-горе, за да започнеш."
                  )}
                </p>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <Button
                  variant="primary"
                  size="lg"
                  disabled={!canRender}
                  onClick={() =>
                    selectedProduct &&
                    void start(selectedProduct, duration, selectedStyle.id)
                  }
                >
                  <Icons.wand />
                  Рендирай видеото
                </Button>
                <Button
                  variant="ghost"
                  disabled={!hasBottle}
                  onClick={() => selectedProduct && preview(selectedProduct)}
                >
                  <Icons.eye />
                  Преглед
                </Button>
              </div>

              {generateAvailable ? (
                liveMode ? null : (
                  <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-cream-faint">
                    <Icons.flag className="mt-px size-3.5 shrink-0 text-warning" />
                    В режим Тренировка видеата се рендират в чернови, нищо не се
                    публикува автоматично.
                  </p>
                )
              ) : (
                <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-warning">
                  <Icons.info className="mt-px size-3.5 shrink-0" />
                  Рендирането на видео работи само локално, на машината на
                  оператора. Тук можеш да разгледаш бутилките и стиловете, но
                  „Рендирай“ не е активно в облака.
                </p>
              )}
            </div>
          </div>
        </div>

        {/* "Последни рендирания" sub-card (server-rendered, slotted here) */}
        <div id="studio-recents" className="scroll-mt-6">
          {recents}
        </div>
      </section>

      {active ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-ink/80 p-4 backdrop-blur-sm"
          onClick={close}
        >
          <div
            ref={panelRef}
            {...panelProps}
            className="relative max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-xl border border-line-strong bg-surface shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex h-12 items-center justify-between border-b border-line px-4">
              <div className="flex items-center gap-2 text-sm text-cream">
                <Icons.wand className="size-4 text-brass" />
                <h2
                  id={dialogTitleId}
                  className="max-w-[18ch] truncate text-sm font-normal"
                  title={active.name}
                >
                  {active.name}
                </h2>
              </div>
              <button
                onClick={close}
                className="grid size-10 shrink-0 -mr-3 cursor-pointer place-items-center text-cream-faint transition-colors hover:text-cream"
                aria-label="Затвори"
              >
                <Icons.x className="size-4" />
              </button>
            </div>

            <div className="p-4">
              <div className="relative mx-auto aspect-[9/16] w-full max-w-[280px] overflow-hidden rounded-lg border border-line bg-ink-2">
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
                ) : phase === "preview" ? (
                  <PreviewScreen
                    product={active}
                    style={selectedStyle}
                    duration={duration}
                  />
                ) : (
                  <GeneratingView
                    step={step}
                    detail={detail}
                    poster={active.image}
                  />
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
                          "bg-brass text-xs font-medium text-white transition-colors hover:bg-brass-strong",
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
                      onClick={() => regenerate(active)}
                    >
                      <Icons.refresh />
                      Отново
                    </Button>
                  </div>
                ) : phase === "error" ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    onClick={() =>
                      start(active, duration, selectedStyle.id)
                    }
                  >
                    <Icons.refresh />
                    Опитай пак
                  </Button>
                ) : phase === "preview" ? (
                  <div className="flex gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      className="flex-1"
                      onClick={() =>
                        start(active, duration, selectedStyle.id)
                      }
                    >
                      <Icons.wand />
                      Рендирай
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      className="flex-1"
                      onClick={close}
                    >
                      Затвори
                    </Button>
                  </div>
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

function StepHead({
  id,
  n,
  title,
  hint,
  done,
  last,
}: {
  id: string;
  n: number;
  title: string;
  hint?: string;
  done: boolean;
  last?: boolean;
}) {
  return (
    <div className="flex items-center gap-3 sm:-ml-11">
      <span
        className={cn(
          "grid size-[30px] shrink-0 place-items-center rounded-full text-white",
          done ? "bg-success" : "bg-cream",
        )}
      >
        {done ? (
          <Icons.check className="size-4" />
        ) : (
          <span className="display text-[14px] font-bold tabular-nums">
            {n}
          </span>
        )}
      </span>
      <h2 id={id} className="display text-xl font-medium leading-tight text-cream">
        {title}
      </h2>
      {hint ? (
        <span className="ml-auto truncate pl-3 text-[12.5px] text-cream-faint">
          {hint}
        </span>
      ) : null}
      {last ? <span className="ml-auto" /> : null}
    </div>
  );
}

function SettingRow({
  icon,
  label,
  sub,
  first,
  children,
}: {
  icon?: React.ReactNode;
  label: string;
  sub: string;
  first?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-3 border-b border-line py-3.5",
        first && "pt-0",
      )}
    >
      <div className="flex items-center gap-2.5">
        {icon ? <span className="shrink-0">{icon}</span> : null}
        <div>
          <div className="text-[13px] font-semibold text-cream">{label}</div>
          <div className="mt-0.5 text-[11.5px] text-cream-faint">{sub}</div>
        </div>
      </div>
      <div className="ml-auto">{children}</div>
    </div>
  );
}

function ToggleSwitch({
  on,
  onChange,
  label,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  // Local-only UI state: these toggles are NOT sent to the pipeline (cosmetic).
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={cn(
        "relative h-6 w-[42px] shrink-0 cursor-pointer rounded-full border-none transition-colors before:absolute before:-inset-2 before:content-['']",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-ink",
        on ? "bg-success" : "bg-line-strong",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 size-5 rounded-full bg-white shadow transition-[left]",
          on ? "left-[19px]" : "left-0.5",
        )}
      />
    </button>
  );
}

/** The 9:16 preview frame shown inline in step 3. */
function PreviewFrame({
  product,
  style,
  duration,
  onPlay,
}: {
  product: StudioProduct | null;
  style: StudioStyle;
  duration: Duration;
  onPlay: () => void;
}) {
  return (
    <div className="w-[236px] shrink-0 overflow-hidden rounded-[20px] border-[6px] border-[#2a221c] shadow-2xl">
      <PreviewScreen
        product={product}
        style={style}
        duration={duration}
        onPlay={product ? onPlay : undefined}
      />
    </div>
  );
}

/** The 9:16 gradient mock screen (shared by the inline frame + modal preview). */
function PreviewScreen({
  product,
  style,
  duration,
  onPlay,
}: {
  product: StudioProduct | null;
  style: StudioStyle;
  duration: Duration;
  onPlay?: () => void;
}) {
  const eyebrow = product
    ? `DrinkBring · ${product.category ?? "Напитка"}`
    : "DrinkBring";
  return (
    <div
      className={cn(
        "relative flex aspect-[9/16] flex-col justify-end overflow-hidden",
        style.tile,
      )}
    >
      {/* Real generated frame for the chosen style (gradient shows till it loads). */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={style.preview}
        alt=""
        loading="lazy"
        className="absolute inset-0 h-full w-full object-cover"
      />
      <div className="absolute left-3 right-3 top-3 flex items-center justify-between">
        <span className="rounded-full border border-white/20 bg-black/35 px-2 py-0.5 font-mono text-[9.5px] tracking-wider text-[#f3e6d4]">
          9:16 · <span className="tabular-nums">{duration}</span>с
        </span>
        <span className="rounded-full border border-white/20 bg-black/35 px-2 py-0.5 font-mono text-[9.5px] tracking-wider text-[#f3e6d4]">
          {style.label}
        </span>
      </div>
      {onPlay ? (
        <button
          type="button"
          onClick={onPlay}
          aria-label="Пусни преглед"
          className="absolute left-1/2 top-1/2 grid size-[54px] -translate-x-1/2 -translate-y-1/2 cursor-pointer place-items-center rounded-full bg-[rgba(247,242,234,0.92)] shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <Icons.play className="size-5 translate-x-px fill-oxblood text-oxblood" />
        </button>
      ) : null}
      <div className="relative bg-gradient-to-t from-black/55 to-transparent px-3.5 pb-4 pt-3.5">
        <div className="text-[9px] font-semibold uppercase tracking-[0.2em] text-[#e8c79a]">
          {eyebrow}
        </div>
        <div className="display mt-1 text-[19px] font-semibold leading-tight text-[#fbf2ea] [text-shadow:0_1px_6px_rgba(0,0,0,0.5)]">
          {product?.name ?? "Избери бутилка"}
        </div>
        <div className="mt-1 text-xs font-semibold tabular-nums text-[#f0e3d2]">
          {product ? (
            <>
              {eur(product.price)}
              {product.volume ? ` · ${product.volume}` : ""}
            </>
          ) : (
            "—"
          )}
        </div>
      </div>
    </div>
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
        <img
          src={poster}
          alt=""
          className="h-full w-full object-contain opacity-20 blur-[1px]"
        />
      ) : null}
      <div className="absolute inset-0 bg-gradient-to-t from-ink via-ink/70 to-transparent" />
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -inset-y-10 -left-1/3 w-1/3 rotate-12 bg-gradient-to-r from-transparent via-brass/15 to-transparent animate-[sweep_1.6s_linear_infinite] motion-reduce:hidden" />
      </div>
      <div className="absolute inset-x-0 bottom-0 space-y-2 p-4">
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
              {current && detail ? (
                <span className="text-cream-faint">{detail}</span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ErrorView({
  poster,
  message,
}: {
  poster: string | null;
  message: string | null;
}) {
  return (
    <div className="absolute inset-0">
      {poster ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={poster}
          alt=""
          className="h-full w-full object-contain opacity-10 blur-[1px]"
        />
      ) : null}
      <div className="absolute inset-0 grid place-items-center p-6 text-center">
        <div role="alert" className="space-y-2">
          <Icons.x className="mx-auto size-8 text-danger" />
          <p className="text-sm text-cream">Генерирането се провали</p>
          {message ? (
            <p className="break-words text-[11px] text-cream-faint">{message}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
