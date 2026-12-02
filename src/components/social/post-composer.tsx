"use client";

/**
 * Публикация — the product-post composer, shown inline in the Студио surface
 * (see studio-surface.tsx). Pick a product, pick one of four styles (Витрина /
 * Сцена / Оферта / Разказ), write the caption, and generate. The server
 * (POST /api/social/generate-post) renders the style's scene FROM the real
 * product photo (kie.ai by default, label locked) and composites the code brand
 * layer, then creates a draft per channel. The render is submitted once and
 * polled every 5s (scene-poll driver), so a slow kie queue never times out — which lands in Социални for the
 * normal „Одобри" flow. „Оферта" additionally shows the −XX% badge picker and
 * requires a product that is genuinely marked down.
 */
import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { InstagramIcon, FacebookIcon, TikTokIcon } from "@/components/ui/brand-icons";
import { runAsyncScene, ScenePollFailure } from "@/lib/scene-poll";

const POST_CEILING_MESSAGE = "Снимката не стана за 8 минути, kie.ai е натоварен. Пробвай пак след малко.";

const CHANNELS = [
  { value: "instagram", label: "Instagram", icon: InstagramIcon },
  { value: "facebook", label: "Facebook", icon: FacebookIcon },
  { value: "tiktok", label: "TikTok", icon: TikTokIcon },
] as const;
type ChannelValue = (typeof CHANNELS)[number]["value"];

const STYLES = [
  { id: "vitrina", name: "Витрина", en: "Studio", hint: "Светло, чисто · ново" },
  { id: "scena", name: "Сцена", en: "Lifestyle", hint: "Атмосферна сцена" },
  { id: "oferta", name: "Оферта", en: "Promo", hint: "Намаление с −XX%" },
  { id: "razkaz", name: "Разказ", en: "Editorial", hint: "Тъмно, кинематографично" },
] as const;
type StyleId = (typeof STYLES)[number]["id"];

const BADGES = [
  { id: "ribbon", name: "Панделка" },
  { id: "min", name: "Минимал" },
  { id: "star", name: "Звезда" },
] as const;
type BadgeId = (typeof BADGES)[number]["id"];

const TONES = [
  { id: "brand", label: "Cognac", a: "#e0623a", b: "#c2410c", ink: "#fff" },
  { id: "gold", label: "Gold", a: "#e4ba64", b: "#a5721c", ink: "#3a2408" },
  { id: "urgent", label: "Red", a: "#fb5a75", b: "#be123c", ink: "#fff" },
] as const;
type ToneId = (typeof TONES)[number]["id"];

const CAPTION_MAX = 2200;

type SearchProduct = {
  sku: string;
  name: string;
  category?: string | null;
  brand_name?: string | null;
  description?: string | null;
  price?: number | null;
  discount_price?: number | null;
  currency?: string | null;
  image?: string | null;
  url?: string | null;
};

function humanizeError(raw: string | null | undefined): string {
  const msg = (raw ?? "").trim();
  if (/[А-Яа-я]/.test(msg)) return msg;
  if (msg.includes("SUPABASE") || msg.includes("OPENAI"))
    return "Системата още не е настроена докрай. Свържи се с човека, който поддържа таблото.";
  if (msg.toLowerCase().includes("credit")) return "Кредитите не достигат. Зареди от Кредити.";
  return "Нещо не се получи. Провери връзката и опитай пак.";
}

function bg(n: number): string {
  return n.toFixed(2).replace(".", ",");
}

function offerOf(p: SearchProduct | null): { pct: number; save: number; oldStr: string; newStr: string } | null {
  const oldP = Number(p?.price ?? 0);
  const newP = Number(p?.discount_price ?? 0);
  if (!(oldP > 0) || !(newP > 0) || newP >= oldP) return null;
  return { pct: Math.round((1 - newP / oldP) * 100), save: Math.round(oldP - newP), oldStr: bg(oldP), newStr: `${bg(newP)} €` };
}

let STAR_PTS = "";
function starPoints(): string {
  if (STAR_PTS) return STAR_PTS;
  const pts: string[] = [];
  for (let i = 0; i < 32; i++) {
    const r = i % 2 ? 39 : 48;
    const a = (Math.PI * i) / 16 - Math.PI / 2;
    pts.push(`${(50 + r * Math.cos(a)).toFixed(1)},${(50 + r * Math.sin(a)).toFixed(1)}`);
  }
  STAR_PTS = pts.join(" ");
  return STAR_PTS;
}

function BadgePreview({ badge, tone, pct, save }: { badge: BadgeId; tone: ToneId; pct: number; save: number }) {
  const t = TONES.find((x) => x.id === tone) ?? TONES[0];
  const grad = `linear-gradient(135deg, ${t.a}, ${t.b})`;
  const pctStr = `−${pct}%`;
  if (badge === "ribbon") {
    return (
      <span className="pointer-events-none absolute right-0 top-0 h-[42%] w-[42%] overflow-hidden">
        <span
          className="display absolute right-[-30%] top-[24%] w-[150%] rotate-45 py-1 text-center text-[10px] font-bold"
          style={{ background: grad, color: t.ink, boxShadow: "0 3px 8px rgba(0,0,0,.3)" }}
        >
          {pctStr}
        </span>
      </span>
    );
  }
  if (badge === "min") {
    return (
      <span className="pointer-events-none absolute right-2 top-2 flex items-center gap-1.5 rounded-lg bg-white/95 px-2 py-1 shadow-lg">
        <span className="display text-sm font-extrabold" style={{ color: t.b }}>
          {pctStr}
        </span>
        <span className="flex flex-col leading-none">
          <span className="text-[7px] font-bold uppercase tracking-wide text-cream-faint">Отстъпка</span>
          <span className="text-[7px] font-semibold text-cream-muted">спести {save} €</span>
        </span>
      </span>
    );
  }
  return (
    <span className="pointer-events-none absolute right-1.5 top-1.5 grid size-[30%] place-items-center">
      <svg viewBox="0 0 100 100" className="absolute inset-0 size-full drop-shadow-md">
        <polygon points={starPoints()} fill={t.b} stroke="rgba(255,255,255,.55)" strokeWidth={2} strokeLinejoin="round" />
      </svg>
      <span className="display relative z-10 text-[10px] font-bold" style={{ color: t.ink }}>
        {pctStr}
      </span>
    </span>
  );
}

export function PostComposer({ live }: { live: boolean }) {
  const [style, setStyle] = React.useState<StyleId>("vitrina");
  const [channels, setChannels] = React.useState<ChannelValue[]>(["instagram", "facebook"]);
  const [product, setProduct] = React.useState<SearchProduct | null>(null);
  const [name, setName] = React.useState("");
  const [headline, setHeadline] = React.useState("");
  const [badge, setBadge] = React.useState<BadgeId>("ribbon");
  const [tone, setTone] = React.useState<ToneId>("brand");
  const [caption, setCaption] = React.useState("");
  const [scheduledAt, setScheduledAt] = React.useState("");

  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<SearchProduct[]>([]);
  const [searching, setSearching] = React.useState(false);

  const [aiBusy, setAiBusy] = React.useState(false);
  const [genBusy, setGenBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Set once a post is generated — swaps the composer for the „готово" panel.
  const [result, setResult] = React.useState<{ url: string; count: number; pct?: number } | null>(null);

  const searchRef = React.useRef<HTMLInputElement>(null);

  const isOffer = style === "oferta";
  const offer = offerOf(product);
  const needsHeadline = style === "scena" || style === "razkaz";

  React.useEffect(() => {
    const q = query.trim();
    let cancelled = false;
    const t = setTimeout(
      async () => {
        if (q.length < 2) {
          if (!cancelled) {
            setResults([]);
            setSearching(false);
          }
          return;
        }
        if (!cancelled) setSearching(true);
        try {
          const res = await fetch(`/api/products/search?q=${encodeURIComponent(q)}`);
          const data = (await res.json()) as { products?: SearchProduct[] };
          if (!cancelled) setResults(Array.isArray(data.products) ? data.products : []);
        } catch {
          if (!cancelled) setResults([]);
        } finally {
          if (!cancelled) setSearching(false);
        }
      },
      q.length < 2 ? 0 : 300,
    );
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query]);

  const toggleChannel = (v: ChannelValue) =>
    setChannels((cur) => (cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]));

  const pickProduct = (p: SearchProduct) => {
    setProduct(p);
    setName(p.name.trim());
    setQuery("");
    setResults([]);
  };

  const aiWrite = async () => {
    if (aiBusy || !product) return;
    setAiBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/social/caption", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channel: channels[0] ?? "instagram",
          product: {
            name: product.name,
            category: product.category ?? undefined,
            brand_name: product.brand_name ?? undefined,
            price: (isOffer ? product.discount_price : product.price) ?? product.price ?? undefined,
            currency: product.currency ?? undefined,
            description: product.description ?? undefined,
          },
        }),
      });
      const data = (await res.json()) as { ok?: boolean; caption?: string; error?: string };
      if (!res.ok || !data.ok || !data.caption) throw new Error(data.error ?? `HTTP ${res.status}`);
      setCaption(data.caption);
    } catch (e) {
      setError(humanizeError((e as Error).message));
    } finally {
      setAiBusy(false);
    }
  };

  const generate = async () => {
    if (genBusy || !product || !caption.trim() || channels.length === 0) return;
    if (isOffer && !offer) return;
    setGenBusy(true);
    setError(null);
    let scheduled_at: string | null = null;
    if (scheduledAt) {
      const d = new Date(scheduledAt);
      if (Number.isNaN(d.getTime())) {
        setError("Избраният час не е валиден.");
        setGenBusy(false);
        return;
      }
      scheduled_at = d.toISOString();
    }
    const payload = {
      style,
      sku: product.sku,
      name: name.trim() || product.name,
      caption: caption.trim(),
      channels,
      scheduled_at,
      ...(isOffer ? { badge, tone } : {}),
      ...(needsHeadline && headline.trim() ? { headline: headline.trim() } : {}),
    };
    type Resp = {
      ok?: boolean;
      status?: "submitted" | "pending" | "ready";
      job?: string;
      url?: string;
      post_ids?: number[];
      pct?: number;
      error?: string;
    };
    /** Server-reported failure (final), as opposed to a network blip (retried). */
    class ServerError extends Error {}
    const send = async (extra: Record<string, unknown>): Promise<Resp> => {
      const res = await fetch("/api/social/generate-post", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...payload, ...extra }),
      });
      let data: Resp;
      try {
        data = (await res.json()) as Resp;
      } catch {
        throw new Error(`HTTP ${res.status}`);
      }
      if (!res.ok || !data.ok) throw new ServerError(data.error ?? `HTTP ${res.status}`);
      return data;
    };
    let done: Resp | null = null;
    try {
      await runAsyncScene({
        submit: async () => {
          const d = await send({ mode: "submit" });
          if (d.status === "ready") {
            done = d; // OpenAI mode finished in one go
            return { taskId: "ready" };
          }
          if (!d.job) throw new Error("Сървърът не върна задача за снимката. Пробвай пак.");
          return { taskId: d.job };
        },
        poll: async (taskId) => {
          if (taskId === "ready" && done) return { status: "ready", url: done.url ?? "" };
          try {
            const d = await send({ mode: "poll", job: taskId });
            if (d.status !== "ready") return { status: "pending" };
            done = d;
            return { status: "ready", url: d.url ?? "" };
          } catch (e) {
            if (e instanceof ServerError) throw new ScenePollFailure(e.message);
            throw e;
          }
        },
        ceilingMessage: POST_CEILING_MESSAGE,
      });
      const data = done as Resp | null;
      if (!data?.url) throw new Error("Снимката не се получи. Пробвай пак.");
      setResult({ url: data.url, count: data.post_ids?.length ?? channels.length, pct: data.pct });
    } catch (e) {
      setError(humanizeError((e as Error).message));
    } finally {
      setGenBusy(false);
    }
  };

  // Fresh composer for the next post — keep the picked style + channels (a
  // batch of posts usually shares them), clear the product-specific bits.
  const reset = () => {
    setResult(null);
    setProduct(null);
    setName("");
    setHeadline("");
    setCaption("");
    setScheduledAt("");
    setError(null);
  };

  const canGen =
    !genBusy && !aiBusy && !!product && caption.trim().length > 0 && channels.length > 0 && (!isOffer || !!offer);

  const dark = style !== "vitrina";
  const previewHeadline = headline.trim() || caption.split("\n")[0]?.trim() || (name || product?.name || "");

  // ── Success panel ─────────────────────────────────────────────────────────
  if (result) {
    const styleName = STYLES.find((s) => s.id === style)?.name ?? "";
    return (
      <section className="space-y-6">
        <Header />
        <div className="card-varnish mx-auto flex max-w-3xl flex-col items-center gap-6 rounded-2xl p-6 sm:flex-row sm:items-stretch">
          <div className="mx-auto w-full max-w-[280px] overflow-hidden rounded-xl border border-line-strong shadow-xl">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={result.url} alt="Готовата публикация" className="block aspect-square w-full object-cover" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-4 text-center sm:text-left">
            <div className="mx-auto flex size-11 items-center justify-center rounded-full bg-success/15 text-success sm:mx-0">
              <Icons.check className="size-6" />
            </div>
            <div>
              <h2 className="display text-2xl font-medium text-cream">Публикацията е готова</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-cream-muted">
                Стил <b className="font-semibold text-cream">{styleName}</b>
                {result.pct != null ? <> · намаление <b className="font-semibold text-cream">−{result.pct}%</b></> : null} ·{" "}
                <span className="tabular-nums">{result.count}</span>{" "}
                {result.count === 1 ? "чернова" : "чернови"} те чакат в{" "}
                <b className="font-semibold text-cream">Социални</b>
                {live ? " за одобрение и публикуване." : ". Нищо не излиза в режим Тренировка."}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 sm:justify-start">
              <Button asChild>
                <Link href="/social">
                  <Icons.arrowRight />
                  Виж в Социални
                </Link>
              </Button>
              <Button variant="secondary" onClick={reset}>
                <Icons.image />
                Създай нова
              </Button>
              <a
                href={result.url}
                download
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-cream-muted transition-colors hover:text-cream"
              >
                <Icons.download className="size-4" />
                Изтегли
              </a>
            </div>
          </div>
        </div>
      </section>
    );
  }

  // ── Composer ──────────────────────────────────────────────────────────────
  return (
    <section className="space-y-6">
      <Header />

      <div className="card-varnish grid gap-6 rounded-2xl p-5 md:grid-cols-[1.5fr_1fr] sm:p-6">
        <div className="space-y-5">
          {/* Style */}
          <div>
            <span className="mb-2.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint">
              Стил
            </span>
            {/* Gallery tiles: each style shows a mini-preview of the picked product
                under that style's look, so the choice is never made blind. */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {STYLES.map((s) => {
                const on = style === s.id;
                const styleDark = s.id === "scena" || s.id === "razkaz";
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setStyle(s.id)}
                    aria-pressed={on}
                    className={cn(
                      "group overflow-hidden rounded-lg border text-left transition-colors cursor-pointer",
                      on ? "border-brass ring-1 ring-brass" : "border-line-strong hover:border-brass",
                    )}
                  >
                    <span className="relative block aspect-[4/3] w-full overflow-hidden">
                      {product?.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={product.image} alt="" className="absolute inset-0 size-full object-cover" />
                      ) : (
                        <span
                          className={cn(
                            "absolute inset-0 grid place-items-center",
                            styleDark
                              ? "bg-gradient-to-br from-ink via-surface-3 to-ink"
                              : "bg-gradient-to-br from-surface-3 via-surface to-surface-2",
                          )}
                        >
                          <Icons.wine className={cn("size-4", styleDark ? "text-white/30" : "text-cream-faint")} />
                        </span>
                      )}
                      <span
                        className={cn(
                          "absolute inset-x-0 bottom-0 h-2/3",
                          styleDark
                            ? "bg-gradient-to-t from-black/70 to-transparent"
                            : "bg-gradient-to-t from-white/75 to-transparent",
                        )}
                      />
                      {s.id === "oferta" ? (
                        <span className="display absolute right-1 top-1 rounded bg-gradient-to-br from-[#e0623a] to-[#c2410c] px-1 py-0.5 text-[8px] font-bold text-white shadow">
                          −{offer?.pct ?? "XX"}%
                        </span>
                      ) : null}
                      {on ? (
                        <span className="absolute left-1 top-1 grid size-4 place-items-center rounded-full bg-brass text-white shadow">
                          <Icons.check className="size-2.5" />
                        </span>
                      ) : null}
                    </span>
                    <span className="block px-2 py-1.5">
                      <span className="block text-xs font-semibold text-cream">{s.name}</span>
                      <span className="mt-0.5 block text-[10px] leading-tight text-cream-faint">{s.hint}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Channels */}
          <div>
            <span className="mb-2.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint">
              Канали
            </span>
            <div className="flex flex-wrap gap-2">
              {CHANNELS.map((c) => {
                const on = channels.includes(c.value);
                const Glyph = c.icon;
                return (
                  <button
                    key={c.value}
                    type="button"
                    onClick={() => toggleChannel(c.value)}
                    aria-pressed={on}
                    className={cn(
                      "inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer sm:min-h-0",
                      on
                        ? "border-brass/50 bg-brass/10 text-brass-strong"
                        : "border-line-strong bg-surface text-cream-muted hover:border-brass hover:text-brass-strong",
                    )}
                  >
                    <Glyph className="size-3.5" />
                    {c.label}
                    {on ? <Icons.check className="size-3" /> : null}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Product */}
          <div>
            <span className="mb-2.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint">
              {isOffer ? "Продукт с намаление" : "Продукт"}
            </span>
            {product ? (
              <div className="flex items-center gap-3 rounded-lg border border-line bg-surface p-2.5">
                {product.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={product.image} alt="" className="size-12 shrink-0 rounded-lg border border-line object-cover" />
                ) : (
                  <span className="grid size-12 shrink-0 place-items-center rounded-lg border border-brass/25 bg-brass/10 text-brass">
                    <Icons.wine className="size-5" />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-cream">{product.name}</div>
                  <div className="truncate font-mono text-[11px]">
                    {isOffer ? (
                      offer ? (
                        <span className="text-success">
                          {offer.oldStr} → {offer.newStr} · −{offer.pct}%
                        </span>
                      ) : (
                        <span className="text-warning">няма отстъпка — избери намален продукт</span>
                      )
                    ) : (
                      <span className="text-cream-faint">
                        {product.price != null ? `${bg(Number(product.price))} €` : "без цена"}
                      </span>
                    )}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setProduct(null);
                    requestAnimationFrame(() => searchRef.current?.focus());
                  }}
                >
                  <Icons.x /> Махни
                </Button>
              </div>
            ) : (
              <div className="relative">
                <div className="flex items-center gap-2 rounded-md border border-line-strong bg-surface px-3 focus-within:border-brass">
                  <Icons.search className="size-4 shrink-0 text-cream-faint" />
                  <input
                    ref={searchRef}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Намери продукт по име, марка или код…"
                    className="h-9 min-w-0 flex-1 bg-transparent text-sm text-cream placeholder:text-cream-faint focus:outline-none"
                  />
                  {searching ? <Icons.loader className="size-3.5 shrink-0 animate-spin text-cream-faint" /> : null}
                </div>
                {results.length > 0 ? (
                  <ul className="absolute z-20 mt-1.5 max-h-72 w-full overflow-y-auto rounded-lg border border-line-strong bg-surface p-1 shadow-xl">
                    {results.map((p) => {
                      const o = offerOf(p);
                      return (
                        <li key={p.url ?? p.sku}>
                          <button
                            type="button"
                            onClick={() => pickProduct(p)}
                            className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left transition-colors hover:bg-surface-2 cursor-pointer"
                          >
                            {p.image ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={p.image} alt="" className="size-9 shrink-0 rounded border border-line object-cover" />
                            ) : (
                              <span className="grid size-9 shrink-0 place-items-center rounded border border-line bg-surface-2 text-cream-faint">
                                <Icons.wine className="size-4" />
                              </span>
                            )}
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium text-cream">{p.name}</span>
                              <span className="block truncate font-mono text-[10.5px]">
                                {o ? (
                                  <span className="text-success">
                                    {o.oldStr} → {o.newStr} · −{o.pct}%
                                  </span>
                                ) : (
                                  <span className="text-cream-faint">
                                    {p.price != null ? `${bg(Number(p.price))} €` : "без цена"}
                                  </span>
                                )}
                              </span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
                <p className="mt-2 text-[11px] text-cream-faint">
                  Снимката се пази точно — сцената се рисува около реалната бутилка.
                </p>
              </div>
            )}
          </div>

          {/* Name + optional headline */}
          {product ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-2.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint">
                  Име върху снимката
                </label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="напр. Beluga Noble 1 л"
                  className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-cream focus:border-brass focus:outline-none"
                />
              </div>
              {needsHeadline ? (
                <div>
                  <label className="mb-2.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint">
                    Заглавие (по избор)
                  </label>
                  <input
                    value={headline}
                    onChange={(e) => setHeadline(e.target.value)}
                    placeholder="празно = първият ред от текста"
                    className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-cream focus:border-brass focus:outline-none"
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Badge picker (offer only) */}
          {isOffer ? (
            <div>
              <span className="mb-2.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint">
                Стил на баджа (−XX%)
              </span>
              <div className="grid grid-cols-3 gap-2">
                {BADGES.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setBadge(b.id)}
                    aria-pressed={badge === b.id}
                    className={cn(
                      "flex flex-col items-center gap-1 rounded-lg border p-2 transition-colors cursor-pointer",
                      badge === b.id ? "border-brass bg-brass/10" : "border-line-strong bg-surface hover:border-brass",
                    )}
                  >
                    <span className="relative grid h-12 w-full place-items-center overflow-hidden rounded bg-gradient-to-br from-surface-3 to-surface-2">
                      <BadgePreview badge={b.id} tone={tone} pct={offer?.pct ?? 29} save={offer?.save ?? 16} />
                    </span>
                    <span className="text-[11px] font-medium text-cream">{b.name}</span>
                  </button>
                ))}
              </div>
              <div className="mt-2 inline-flex overflow-hidden rounded-full border border-line-strong">
                {TONES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTone(t.id)}
                    className={cn(
                      "px-3 py-1 text-[11px] font-semibold transition-colors cursor-pointer",
                      tone === t.id ? "bg-brass text-white" : "bg-surface text-cream-muted hover:text-brass-strong",
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {/* Caption */}
          <div>
            <div className="mb-2.5 flex items-center justify-between gap-3">
              <label className="text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint">
                Текст на публикацията
              </label>
              <button
                type="button"
                onClick={aiWrite}
                disabled={aiBusy || !product}
                title={!product ? "Прикачи продукт, за да напише AI" : undefined}
                className="-my-2 inline-flex items-center gap-1.5 py-2 text-xs font-semibold text-brass transition-colors hover:text-brass-strong disabled:cursor-not-allowed disabled:text-cream-faint cursor-pointer"
              >
                {aiBusy ? <Icons.loader className="size-3.5 animate-spin" /> : <Icons.sparkles className="size-3.5" />}
                {caption.trim() ? "Пренапиши с AI" : "Напиши с AI"}
              </button>
            </div>
            <textarea
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              disabled={aiBusy}
              rows={5}
              placeholder="Първият ред става заглавие за Сцена/Разказ…"
              className="min-h-28 w-full resize-y rounded-lg border border-line-strong bg-surface p-3.5 text-sm leading-relaxed text-cream focus:border-brass focus:outline-none disabled:opacity-60"
            />
            <div className="mt-1.5 text-right">
              <span
                className={cn(
                  "font-mono text-[11px] tabular-nums",
                  caption.length > CAPTION_MAX ? "text-warning" : "text-cream-faint",
                )}
              >
                {caption.length} / {CAPTION_MAX.toLocaleString("bg-BG")}
              </span>
            </div>
          </div>

          {/* Schedule */}
          <div>
            <label className="mb-2.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint">
              По график (по избор · празно = следващ слот)
            </label>
            <input
              type="datetime-local"
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              className="rounded-md border border-line-strong bg-surface px-3 py-2 text-xs tabular-nums text-cream focus:border-brass focus:outline-none [color-scheme:light]"
            />
          </div>

          {error ? (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/5 p-3 text-xs text-cream-muted">
              <Icons.x className="mt-0.5 size-3.5 shrink-0 text-danger" />
              {error}
            </div>
          ) : null}

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <span className="text-[10.5px] text-cream-faint">
              {live
                ? "На живо · публикуването минава през „Одобри“ в Социални."
                : "Тренировка · нищо не излиза. Черновата минава през „Одобри“."}
            </span>
            <Button size="lg" onClick={generate} disabled={!canGen}>
              {genBusy ? <Icons.loader className="animate-spin" /> : <Icons.sparkles />}
              {genBusy ? "Генерирам… 1-5 мин" : "Генерирай публикация"}
            </Button>
          </div>
        </div>

        {/* Live preview */}
        <aside className="md:sticky md:top-4 md:self-start">
          <div className="mb-3 text-center text-[11px] uppercase tracking-[0.12em] text-cream-faint">Преглед</div>
          <div className="mx-auto w-full max-w-[300px] overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-xl">
            <div className="relative grid aspect-square place-items-center overflow-hidden bg-gradient-to-br from-surface-3 via-surface to-ink">
              {product?.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={product.image} alt="" className="absolute inset-0 size-full object-cover" />
              ) : (
                <div className="flex flex-col items-center gap-2 text-cream-faint">
                  <Icons.image className="size-5" />
                  <span className="text-[11px]">Избери продукт</span>
                </div>
              )}
              {product ? (
                <>
                  <span
                    className={cn(
                      "absolute inset-x-0 bottom-0 h-1/2",
                      dark ? "bg-gradient-to-t from-black/65 to-transparent" : "bg-gradient-to-t from-white/80 to-transparent",
                    )}
                  />
                  {isOffer && offer ? <BadgePreview badge={badge} tone={tone} pct={offer.pct} save={offer.save} /> : null}
                  <div className={cn("absolute inset-x-3 bottom-3", dark ? "text-white" : "text-ink")}>
                    {isOffer && offer ? (
                      <div className="text-right">
                        <div className="text-[8px] font-bold uppercase tracking-[0.16em] text-gold">Само тази седмица</div>
                        <div className="display truncate text-sm font-bold">{name || product.name}</div>
                        <div className="mt-0.5 flex items-baseline justify-end gap-1.5">
                          <span className="text-[10px] text-white/60 line-through">{offer.oldStr}</span>
                          <span className="display text-base font-bold">{offer.newStr}</span>
                        </div>
                      </div>
                    ) : style === "vitrina" ? (
                      <div className="flex items-end justify-between gap-2">
                        <div className="min-w-0">
                          <div className="display truncate text-sm font-bold">{name || product.name}</div>
                          <div className="truncate text-[8px] font-semibold uppercase tracking-wide opacity-70">
                            {product.category ?? ""}
                          </div>
                        </div>
                        {product.price != null ? (
                          <div className="display shrink-0 text-sm font-bold text-brass-strong">
                            {bg(Number(product.discount_price ?? product.price))} €
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <div>
                        <div className="display line-clamp-2 text-sm font-bold leading-tight">{previewHeadline}</div>
                        <div className="mt-1 truncate text-[8px] font-semibold uppercase tracking-wide opacity-80">
                          {name || product.name}
                        </div>
                      </div>
                    )}
                  </div>
                </>
              ) : null}
            </div>
            <div className="px-3 py-2.5">
              <p className="line-clamp-3 text-[11px] leading-relaxed text-cream-muted">
                <span className="font-semibold text-cream">drinkbring</span>{" "}
                {caption.trim() || "Текстът на публикацията се появява тук."}
              </p>
            </div>
          </div>
          <p className="mx-auto mt-3 max-w-[300px] text-center text-[10.5px] text-cream-faint">
            Прегледът е приблизителен. Готовата снимка се рисува с реалния етикет при генериране.
          </p>
        </aside>
      </div>
    </section>
  );
}

/** Shared header for both the composer and the success panel. */
function Header() {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-[0.18em] text-brass">Студио</p>
      <h1 className="display mt-1 text-3xl font-medium leading-[1.05] text-cream">Създай публикация</h1>
      <p className="mt-1.5 text-sm leading-relaxed text-cream-muted">
        Снимка за Instagram, Facebook и TikTok от реалната бутилка. Избери стил, продукт и текст,{" "}
        <b className="font-semibold text-cream">1:1</b>.
      </p>
    </div>
  );
}
