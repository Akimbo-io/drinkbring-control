"use client";

/**
 * Публикация — the product-post composer. Pick a product, pick one of four
 * styles (Витрина / Сцена / Оферта / Разказ), write the caption, and generate.
 * The server (POST /api/social/generate-post) renders the style's scene FROM the
 * real product photo on gpt-image-2 (label locked) and composites the code brand
 * layer, then creates a draft per channel. „Оферта" additionally shows the −XX%
 * badge picker and requires a product that is genuinely marked down.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { useDialogA11y } from "@/components/ui/use-dialog-a11y";
import { InstagramIcon, FacebookIcon, TikTokIcon } from "@/components/ui/brand-icons";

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
    return "Системата още не е настроена докрай. Свържи се с Anchor Media.";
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

export function PostComposeButton({ live }: { live: boolean }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Icons.image /> Публикация
      </Button>
      {open ? <PostComposeModal live={live} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function PostComposeModal({ live, onClose }: { live: boolean; onClose: () => void }) {
  const router = useRouter();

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

  const titleId = React.useId();
  const { panelRef, panelProps } = useDialogA11y({ onClose, titleId });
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
    try {
      const res = await fetch("/api/social/generate-post", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          style,
          sku: product.sku,
          name: name.trim() || product.name,
          caption: caption.trim(),
          channels,
          scheduled_at,
          ...(isOffer ? { badge, tone } : {}),
          ...(needsHeadline && headline.trim() ? { headline: headline.trim() } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      router.refresh();
      onClose();
    } catch (e) {
      setError(humanizeError((e as Error).message));
    } finally {
      setGenBusy(false);
    }
  };

  const canGen =
    !genBusy && !aiBusy && !!product && caption.trim().length > 0 && channels.length > 0 && (!isOffer || !!offer);

  const dark = style !== "vitrina";
  const previewHeadline = headline.trim() || caption.split("\n")[0]?.trim() || (name || product?.name || "");

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/80 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        ref={panelRef}
        {...panelProps}
        className="relative flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-line-strong bg-ink-2 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-line px-5">
          <div className="flex items-center gap-2">
            <Icons.image className="size-4 text-brass" />
            <h2 id={titleId} className="text-sm font-medium text-cream">
              Публикация
            </h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Затвори"
            className="-m-2.5 p-2.5 text-cream-faint transition-colors hover:text-cream cursor-pointer"
          >
            <Icons.x className="size-5" />
          </button>
        </header>

        <div className="grid flex-1 gap-5 overflow-y-auto p-5 md:grid-cols-[1.5fr_1fr]">
          <section className="space-y-5">
            {/* Style */}
            <div>
              <span className="mb-2.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint">
                Стил
              </span>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {STYLES.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setStyle(s.id)}
                    aria-pressed={style === s.id}
                    className={cn(
                      "rounded-lg border p-2 text-left transition-colors cursor-pointer",
                      style === s.id ? "border-brass bg-brass/10" : "border-line-strong bg-surface hover:border-brass",
                    )}
                  >
                    <span className="block text-xs font-semibold text-cream">{s.name}</span>
                    <span className="block text-[10px] text-cream-faint">{s.hint}</span>
                  </button>
                ))}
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
          </section>

          {/* Live preview */}
          <aside className="md:sticky md:top-0 md:self-start">
            <div className="mb-3 text-center text-[11px] uppercase tracking-[0.12em] text-cream-faint">Преглед</div>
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
            <p className="mx-auto mt-3 max-w-[260px] text-center text-[10.5px] text-cream-faint">
              Прегледът е приблизителен. Готовата снимка се рисува с реалния етикет при генериране.
            </p>
          </aside>
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-3">
          <span className="text-[10.5px] text-cream-faint">
            {live
              ? "На живо · публикуването минава през „Одобри“ на картата."
              : "Тренировка · нищо не излиза. Минава през „Одобри“."}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              Откажи
            </Button>
            <Button size="sm" onClick={generate} disabled={!canGen}>
              {genBusy ? <Icons.loader className="animate-spin" /> : <Icons.sparkles />}
              {genBusy ? "Генерирам… ~1 мин" : "Генерирай"}
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
}
