"use client";

/**
 * Реклама — the static-ad composer (inline, page-level). Pick any product, write
 * the caption, and generate. The server (POST /api/social/generate-ad) renders a
 * premium scene FROM the real product photo on gpt-image-2 (label locked) and
 * composites the code brand layer — DrinkBring badge, name, current price and CTA
 * — then creates a draft per channel. Works for any product (no discount needed);
 * for a −XX% offer post use „Оферта" on the Социални page.
 *
 * Unlike the Оферта modal, this one lives on its own page and shows the finished
 * image right here after generating, so there's no "where did it go" moment.
 */
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { InstagramIcon, FacebookIcon, TikTokIcon } from "@/components/ui/brand-icons";

const CHANNELS = [
  { value: "instagram", label: "Instagram", icon: InstagramIcon },
  { value: "facebook", label: "Facebook", icon: FacebookIcon },
  { value: "tiktok", label: "TikTok", icon: TikTokIcon },
] as const;
type ChannelValue = (typeof CHANNELS)[number]["value"];

const TONES = [
  { id: "brand", label: "Cognac", swatch: "#c2410c" },
  { id: "gold", label: "Gold", swatch: "#a5721c" },
  { id: "urgent", label: "Red", swatch: "#be123c" },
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
    return "Системата още не е настроена докрай. Свържи се с Anchor Media.";
  if (msg.toLowerCase().includes("credit")) return "Кредитите не достигат. Зареди от Кредити.";
  return "Нещо не се получи. Провери връзката и опитай пак.";
}

function bg(n: number): string {
  return n.toFixed(2).replace(".", ",");
}

/** Effective sell price (discounted if any). */
function priceOf(p: SearchProduct | null): number {
  const disc = Number(p?.discount_price ?? 0);
  return disc > 0 ? disc : Number(p?.price ?? 0);
}

export function AdComposer({ live }: { live: boolean }) {
  const router = useRouter();

  const [channels, setChannels] = React.useState<ChannelValue[]>(["instagram", "facebook"]);
  const [product, setProduct] = React.useState<SearchProduct | null>(null);
  const [name, setName] = React.useState("");
  const [tone, setTone] = React.useState<ToneId>("brand");
  const [overline, setOverline] = React.useState("");
  const [cta, setCta] = React.useState("");
  const [caption, setCaption] = React.useState("");
  const [scheduledAt, setScheduledAt] = React.useState("");

  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<SearchProduct[]>([]);
  const [searching, setSearching] = React.useState(false);

  const [aiBusy, setAiBusy] = React.useState(false);
  const [genBusy, setGenBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [resultUrl, setResultUrl] = React.useState<string | null>(null);

  const searchRef = React.useRef<HTMLInputElement>(null);
  const price = priceOf(product);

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
            price: priceOf(product) || undefined,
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

  const canGen =
    !genBusy && !aiBusy && !!product && price > 0 && caption.trim().length > 0 && channels.length > 0;

  const generate = async () => {
    if (!canGen || !product) return;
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
    try {
      const res = await fetch("/api/social/generate-ad", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sku: product.sku,
          tone,
          name: name.trim() || product.name,
          overline: overline.trim() || undefined,
          cta: cta.trim() || undefined,
          caption: caption.trim(),
          channels,
          scheduled_at,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        url?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.url) throw new Error(data.error ?? `HTTP ${res.status}`);
      setResultUrl(data.url);
      router.refresh();
    } catch (e) {
      setError(humanizeError((e as Error).message));
    } finally {
      setGenBusy(false);
    }
  };

  const reset = () => {
    setResultUrl(null);
    setProduct(null);
    setName("");
    setOverline("");
    setCta("");
    setCaption("");
    setScheduledAt("");
    setError(null);
    requestAnimationFrame(() => searchRef.current?.focus());
  };

  // ── Success: show the finished ad right here ──────────────────────────────
  if (resultUrl) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-line bg-surface p-5 text-center shadow-sm">
        <div className="mx-auto mb-4 flex size-11 items-center justify-center rounded-full bg-success/12 text-success">
          <Icons.check className="size-6" />
        </div>
        <h2 className="text-base font-semibold text-cream">Рекламата е готова</h2>
        <p className="mt-1 text-sm text-cream-muted">
          Черновата чака в Социални. {live ? "Публикува се след „Одобри“." : "В Тренировка нищо не излиза."}
        </p>
        <div className="mx-auto mt-4 overflow-hidden rounded-xl border border-line-strong">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={resultUrl} alt="Генерираната реклама" className="block aspect-square w-full object-cover" />
        </div>
        <div className="mt-5 flex items-center justify-center gap-2">
          <Button asChild variant="ghost" size="sm">
            <Link href="/social">
              <Icons.image /> Виж в Социални
            </Link>
          </Button>
          <Button size="sm" onClick={reset}>
            <Icons.sparkles /> Създай още една
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-5 rounded-2xl border border-line bg-surface p-5 shadow-sm md:grid-cols-[1.5fr_1fr]">
      <section className="space-y-5">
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

        {/* Product (any) */}
        <div>
          <span className="mb-2.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint">
            Продукт
          </span>
          {product ? (
            <div className="flex items-center gap-3 rounded-lg border border-line bg-surface p-2.5">
              {product.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={product.image}
                  alt=""
                  className="size-12 shrink-0 rounded-lg border border-line object-cover"
                />
              ) : (
                <span className="grid size-12 shrink-0 place-items-center rounded-lg border border-brass/25 bg-brass/10 text-brass">
                  <Icons.wine className="size-5" />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-cream">{product.name}</div>
                <div className="truncate font-mono text-[11px] text-cream-faint">
                  {price > 0 ? (
                    <span className="text-success">{bg(price)} €</span>
                  ) : (
                    <span className="text-warning">няма цена — избери друг продукт</span>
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
                {searching ? (
                  <Icons.loader className="size-3.5 shrink-0 animate-spin text-cream-faint" />
                ) : null}
              </div>
              {results.length > 0 ? (
                <ul className="absolute z-20 mt-1.5 max-h-72 w-full overflow-y-auto rounded-lg border border-line-strong bg-surface p-1 shadow-xl">
                  {results.map((p) => {
                    const pp = priceOf(p);
                    return (
                      <li key={p.url ?? p.sku}>
                        <button
                          type="button"
                          onClick={() => pickProduct(p)}
                          className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left transition-colors hover:bg-surface-2 cursor-pointer"
                        >
                          {p.image ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={p.image}
                              alt=""
                              className="size-9 shrink-0 rounded border border-line object-cover"
                            />
                          ) : (
                            <span className="grid size-9 shrink-0 place-items-center rounded border border-line bg-surface-2 text-cream-faint">
                              <Icons.wine className="size-4" />
                            </span>
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-cream">{p.name}</span>
                            <span className="block truncate font-mono text-[10.5px] text-cream-faint">
                              {pp > 0 ? `${bg(pp)} €` : "без цена"}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              <p className="mt-2 text-[11px] text-cream-faint">
                Работи с всеки продукт. Цената идва от каталога, снимката пази точния етикет.
              </p>
            </div>
          )}
        </div>

        {product ? (
          <>
            {/* Editable display name */}
            <div>
              <label className="mb-2.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint">
                Име на картинката
              </label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="напр. Beluga Noble 1 л"
                className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-cream focus:border-brass focus:outline-none"
              />
            </div>

            {/* Overline + CTA (optional) */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-2.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint">
                  Надпис отгоре (по избор)
                </label>
                <input
                  value={overline}
                  onChange={(e) => setOverline(e.target.value)}
                  placeholder="напр. Ново в Drink Bring"
                  className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-cream focus:border-brass focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-2.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint">
                  Бутон (по избор)
                </label>
                <input
                  value={cta}
                  onChange={(e) => setCta(e.target.value)}
                  placeholder="Поръчай сега"
                  className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-cream focus:border-brass focus:outline-none"
                />
              </div>
            </div>

            {/* Accent tone */}
            <div>
              <span className="mb-2.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint">
                Акцент
              </span>
              <div className="inline-flex overflow-hidden rounded-full border border-line-strong">
                {TONES.map((tn) => (
                  <button
                    key={tn.id}
                    type="button"
                    onClick={() => setTone(tn.id)}
                    aria-pressed={tone === tn.id}
                    className={cn(
                      "inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold transition-colors cursor-pointer",
                      tone === tn.id ? "bg-brass text-white" : "bg-surface text-cream-muted hover:text-brass-strong",
                    )}
                  >
                    <span className="size-2.5 rounded-full" style={{ background: tn.swatch }} />
                    {tn.label}
                  </button>
                ))}
              </div>
            </div>
          </>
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
              {aiBusy ? (
                <Icons.loader className="size-3.5 animate-spin" />
              ) : (
                <Icons.sparkles className="size-3.5" />
              )}
              {caption.trim() ? "Пренапиши с AI" : "Напиши с AI"}
            </button>
          </div>
          <textarea
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            disabled={aiBusy}
            rows={5}
            placeholder="Първият ред става заглавие…"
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
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/5 p-3 text-xs text-cream-muted"
          >
            <Icons.x className="mt-0.5 size-3.5 shrink-0 text-danger" />
            {error}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
          <span className="text-[10.5px] text-cream-faint">
            {live
              ? "На живо · публикуването минава през „Одобри“ на картата."
              : "Тренировка · нищо не излиза. Минава през „Одобри“."}
          </span>
          <Button size="sm" onClick={generate} disabled={!canGen}>
            {genBusy ? <Icons.loader className="animate-spin" /> : <Icons.sparkles />}
            {genBusy ? "Генерирам… ~1 мин" : "Генерирай рекламата"}
          </Button>
        </div>
      </section>

      {/* Live preview */}
      <aside className="md:sticky md:top-4 md:self-start">
        <div className="mb-3 text-center text-[11px] uppercase tracking-[0.12em] text-cream-faint">
          Преглед
        </div>
        <div className="mx-auto w-full max-w-[260px] overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-xl">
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
            {product && price > 0 ? (
              <>
                <span className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/60 to-transparent" />
                <div className="absolute inset-x-3 bottom-3 text-right text-white">
                  {overline.trim() ? (
                    <div className="text-[8px] font-bold uppercase tracking-[0.16em] text-gold">
                      {overline.trim()}
                    </div>
                  ) : null}
                  <div className="display truncate text-sm font-bold">{name || product.name}</div>
                  <div className="display mt-0.5 text-base font-bold">{bg(price)} €</div>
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
        <p className="mx-auto mt-3 max-w-[260px] text-center text-[10.5px] text-cream-faint">
          Готовата снимка се рисува с реалния етикет и брандовия слой при генериране.
        </p>
      </aside>
    </div>
  );
}
