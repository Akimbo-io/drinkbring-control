"use client";

/**
 * Текстова публикация — the lighter, secondary Социални composer, opened as a
 * modal from the page header (the primary surface is the video composer). A
 * single writing surface: channels → attached product → caption with AI
 * write/rewrite → suggested hashtags → schedule, beside a live phone preview.
 *
 * Everything wires to EXISTING endpoints — no schema change:
 *  - product typeahead   → GET  /api/products/search   (drives the AI caption + preview)
 *  - "Напиши с AI"        → POST /api/social/caption     (platform-aware caption, with hashtags)
 *  - create draft(s)      → POST /api/social/posts       (one draft per selected channel)
 *
 * The attached product powers the caption and the preview; its link isn't
 * persisted on the post (the posts API takes channel/caption/schedule only).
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

const CAPTION_MAX = 2200;

type SearchProduct = {
  sku: string;
  name: string;
  category?: string | null;
  brand_name?: string | null;
  description?: string | null;
  price?: number | null;
  currency?: string | null;
  image?: string | null;
  url?: string | null;
};

/** Bulgarian-only errors: Cyrillic server messages pass through; known causes
 *  get a friendly line; anything else falls back to a generic. */
function humanizeError(raw: string | null | undefined): string {
  const msg = (raw ?? "").trim();
  if (/[А-Яа-я]/.test(msg)) return msg;
  if (msg.includes("SUPABASE_SERVICE_ROLE_KEY"))
    return "Системата още не е настроена докрай. Свържи се с човека, който поддържа таблото.";
  if (msg.toLowerCase().includes("credit"))
    return "Кредитите не достигат за AI текста. Зареди от Кредити.";
  if (msg.includes("caption too long"))
    return "Текстът е твърде дълъг, съкрати го и опитай пак.";
  if (msg.includes("scheduled_at is in the past"))
    return "Избраният час вече е минал, избери бъдещ.";
  return "Нещо не се получи. Провери връзката и опитай пак.";
}

/** A product field → a clean hashtag (keeps Cyrillic/Latin/digits, drops the rest). */
function tagify(s: string): string {
  const core = s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  return core ? `#${core}` : "";
}

/** Header trigger + modal, mirroring the video composer's secondary entry point. */
export function SocialComposeButton({ live }: { live: boolean }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Icons.pen /> Текстова публикация
      </Button>
      {open ? <SocialComposeModal live={live} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function SocialComposeModal({
  live,
  onClose,
}: {
  live: boolean;
  onClose: () => void;
}) {
  const router = useRouter();

  const [channels, setChannels] = React.useState<ChannelValue[]>([
    "instagram",
    "facebook",
  ]);
  const [caption, setCaption] = React.useState("");
  const [scheduledAt, setScheduledAt] = React.useState("");
  const [product, setProduct] = React.useState<SearchProduct | null>(null);

  // Product typeahead
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<SearchProduct[]>([]);
  const [searching, setSearching] = React.useState(false);

  const [aiBusy, setAiBusy] = React.useState(false);
  const [submitBusy, setSubmitBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const titleId = React.useId();
  const captionLabelId = React.useId();
  const channelLabelId = React.useId();
  const productLabelId = React.useId();
  const scheduleId = React.useId();

  const { panelRef, panelProps } = useDialogA11y({ onClose, titleId });

  // Focus targets for controls that unmount on click (keeps keyboard place).
  const captionRef = React.useRef<HTMLTextAreaElement>(null);
  const searchRef = React.useRef<HTMLInputElement>(null);

  const primary: ChannelValue = channels[0] ?? "instagram";
  const activeChannel = CHANNELS.find((c) => c.value === primary) ?? CHANNELS[0];

  // Debounced product search.
  React.useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/products/search?q=${encodeURIComponent(q)}`);
        const data = (await res.json()) as { products?: SearchProduct[] };
        if (!cancelled) setResults(Array.isArray(data.products) ? data.products : []);
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query]);

  const toggleChannel = (v: ChannelValue) =>
    setChannels((cur) =>
      cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v],
    );

  const pickProduct = (p: SearchProduct) => {
    setProduct(p);
    setQuery("");
    setResults([]);
    // The picked result button is about to unmount — park focus somewhere stable.
    requestAnimationFrame(() => captionRef.current?.focus());
  };

  // Hashtag suggestions grounded in the attached product (brand + category),
  // plus the brand tag. Click appends to the caption.
  const hashtagSuggestions = React.useMemo(() => {
    const out: string[] = [];
    const push = (t: string) => {
      if (t && !out.includes(t)) out.push(t);
    };
    push("#drinkbring");
    if (product?.brand_name) push(tagify(product.brand_name));
    if (product?.category) push(tagify(product.category));
    return out;
  }, [product]);

  const addHashtag = (tag: string) => {
    setCaption((c) => {
      if (c.split(/\s+/).includes(tag)) return c; // already there
      const sep = c.length === 0 || c.endsWith("\n") ? "" : c.endsWith(" ") ? "" : " ";
      return `${c}${sep}${tag}`;
    });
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
          channel: primary,
          product: {
            name: product.name,
            category: product.category ?? undefined,
            brand_name: product.brand_name ?? undefined,
            price: product.price ?? undefined,
            currency: product.currency ?? undefined,
            description: product.description ?? undefined,
          },
        }),
      });
      const data = (await res.json()) as { ok?: boolean; caption?: string; error?: string };
      if (!res.ok || !data.ok || !data.caption) {
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }
      setCaption(data.caption);
    } catch (e) {
      setError(humanizeError((e as Error).message));
    } finally {
      setAiBusy(false);
    }
  };

  const submit = async () => {
    if (submitBusy || !caption.trim() || channels.length === 0) return;
    setSubmitBusy(true);
    setError(null);
    let scheduled_at: string | null = null;
    if (scheduledAt) {
      const d = new Date(scheduledAt);
      if (Number.isNaN(d.getTime())) {
        setError("Избраният час не е валиден.");
        setSubmitBusy(false);
        return;
      }
      scheduled_at = d.toISOString();
    }
    try {
      const cap = caption.trim();
      const attempted = channels;
      const outcomes = await Promise.all(
        attempted.map(async (channel) => {
          try {
            const res = await fetch("/api/social/posts", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ channel, caption: cap, scheduled_at }),
            });
            const data = (await res.json().catch(() => ({}))) as {
              ok?: boolean;
              error?: string;
            };
            return { channel, ok: res.ok && data.ok === true, error: data.error };
          } catch (e) {
            // A network throw must become a failed outcome, not reject the whole
            // batch, so the failed-set narrowing below still runs and a retry
            // can't duplicate channels that already succeeded server-side.
            return { channel, ok: false, error: (e as Error).message };
          }
        }),
      );
      router.refresh();
      const failed = outcomes.filter((o) => !o.ok);
      if (failed.length === attempted.length) {
        // All failed — keep the form intact so the operator can retry as-is.
        setError(humanizeError(failed[0]?.error));
      } else if (failed.length > 0) {
        // Partial — the succeeded channels are now drafts. Narrow the selection
        // to ONLY the failed ones so a retry can't duplicate the successes.
        setChannels(failed.map((f) => f.channel));
        setError(
          `Част от каналите не успяха (${failed.length} от ${attempted.length}). Останалите са създадени; остават само неуспелите за повторен опит.`,
        );
      } else {
        // All good — the queue on the page refreshes; close the composer.
        onClose();
      }
    } catch (e) {
      setError(humanizeError((e as Error).message));
    } finally {
      setSubmitBusy(false);
    }
  };

  // Live-preview derivations.
  const cap = caption.trim();
  const split = cap.indexOf("\n");
  const previewTitle = (split > 0 ? cap.slice(0, split) : cap).trim();
  const previewBody = split > 0 ? cap.slice(split + 1).trim() : "";
  const whenLabel = scheduledAt
    ? new Date(scheduledAt).toLocaleString("bg-BG", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "следващ слот в опашката";

  const canSubmit =
    !submitBusy &&
    !aiBusy &&
    caption.trim().length > 0 &&
    caption.trim().length <= CAPTION_MAX &&
    channels.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        {...panelProps}
        className="relative flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-line-strong bg-ink-2 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-line px-5">
          <div className="flex items-center gap-2">
            <Icons.pen className="size-4 text-brass" />
            <h2 id={titleId} className="text-sm font-medium text-cream">
              Текстова публикация
            </h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Затвори"
            className="p-2.5 -m-2.5 text-cream-faint transition-colors hover:text-cream cursor-pointer"
          >
            <Icons.x className="size-5" />
          </button>
        </header>

        <div className="grid flex-1 gap-5 overflow-y-auto p-5 md:grid-cols-[1.5fr_1fr]">
          {/* ── writing surface ─────────────────────────────────────────── */}
          <section className="space-y-5">
            {/* Channels */}
            <div>
              <span
                id={channelLabelId}
                className="mb-2.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint"
              >
                Канали
              </span>
              <div className="flex flex-wrap gap-2" role="group" aria-labelledby={channelLabelId}>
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
              <p className="mt-2 text-[11px] text-cream-faint">
                Една чернова се създава за всеки избран канал.
              </p>
            </div>

            {/* Attached product */}
            <div>
              <span
                id={productLabelId}
                className="mb-2.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint"
              >
                Прикачен продукт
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
                    <div className="truncate text-sm font-medium text-cream">
                      {product.name}
                    </div>
                    <div className="truncate font-mono text-[11px] text-cream-faint">
                      {[
                        product.category,
                        product.price != null
                          ? `${product.price.toFixed(2)} ${product.currency ?? "EUR"}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setProduct(null);
                      // The "Махни" button unmounts — return focus to the search field.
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
                      aria-labelledby={productLabelId}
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
                      {results.map((p) => (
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
                              <span className="block truncate text-xs font-medium text-cream">
                                {p.name}
                              </span>
                              <span className="block truncate font-mono text-[10.5px] text-cream-faint">
                                {[p.category, p.price != null ? `${p.price.toFixed(2)} ${p.currency ?? "EUR"}` : null]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <p className="mt-2 text-[11px] text-cream-faint">
                    По избор. Прикаченият продукт помага на AI да напише точния текст.
                  </p>
                </div>
              )}
            </div>

            {/* Caption + AI write */}
            <div>
              <div className="mb-2.5 flex items-center justify-between gap-3">
                <label
                  id={captionLabelId}
                  htmlFor={`${captionLabelId}-ta`}
                  className="text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint"
                >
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
              {!product ? (
                <p className="mb-2 text-[11px] text-cream-faint sm:hidden">
                  Прикачи продукт, за да напише AI.
                </p>
              ) : null}
              <textarea
                ref={captionRef}
                id={`${captionLabelId}-ta`}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                disabled={aiBusy}
                rows={7}
                placeholder={"Първият ред става заглавие.\nОстаналото е текстът на поста…"}
                className="min-h-40 w-full resize-y rounded-lg border border-line-strong bg-surface p-3.5 text-sm leading-relaxed text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/30 disabled:opacity-60"
              />
              <div className="mt-1.5 flex items-center justify-between gap-3">
                <span className="text-[11px] text-cream-faint">Първият ред става заглавие.</span>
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

            {/* Suggested hashtags */}
            <div>
              <span className="mb-2.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint">
                Предложени хаштагове
              </span>
              <div className="flex flex-wrap gap-2">
                {hashtagSuggestions.map((tag) => {
                  const used = caption.split(/\s+/).includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => addHashtag(tag)}
                      aria-pressed={used}
                      className={cn(
                        "inline-flex min-h-10 items-center rounded-full border px-3 py-1 text-xs transition-colors cursor-pointer sm:min-h-0",
                        used
                          ? "border-brass/40 bg-brass/10 text-brass-strong"
                          : "border-line-strong bg-surface text-cream-muted hover:border-brass hover:text-brass-strong",
                      )}
                    >
                      {used ? "✓ " : "+ "}
                      {tag}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-[11px] text-cream-faint">
                {product
                  ? "Подсказани от прикачения продукт. AI текстът също добавя точни хаштагове."
                  : "Прикачи продукт за хаштагове по марка и категория."}
              </p>
            </div>

            {/* Schedule */}
            <div>
              <label
                htmlFor={scheduleId}
                className="mb-2.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint"
              >
                По график (по избор · празно = следващ слот)
              </label>
              <input
                id={scheduleId}
                type="datetime-local"
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
                className="rounded-md border border-line-strong bg-surface px-3 py-2 text-xs tabular-nums text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/30 [color-scheme:light]"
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
          </section>

          {/* ── live preview ────────────────────────────────────────────── */}
          <aside className="md:sticky md:top-0 md:self-start">
            <div className="mb-3 flex items-center justify-center gap-2 text-[11px] uppercase tracking-[0.12em] text-cream-faint">
              <activeChannel.icon className="size-3.5" />
              {activeChannel.label}
            </div>
            <div className="mx-auto w-full max-w-[248px] overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-xl">
              <div className="flex items-center gap-2.5 border-b border-line px-3 py-2.5">
                <span className="display grid size-7 place-items-center rounded-full bg-brass text-[13px] font-medium text-white">
                  D
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-cream">drinkbring</div>
                  <div className="font-mono text-[10px] text-cream-faint">
                    Sofia · спонсорирано
                  </div>
                </div>
              </div>

              <div className="relative grid aspect-square place-items-center overflow-hidden bg-gradient-to-br from-surface-3 via-surface to-ink px-5 text-center">
                {product?.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={product.image} alt="" className="absolute inset-0 size-full object-cover" />
                ) : (
                  <span
                    aria-hidden
                    className="absolute inset-0 bg-[radial-gradient(120%_80%_at_72%_16%,hsl(24_80%_45%/0.22),transparent_56%),radial-gradient(95%_72%_at_24%_94%,hsl(0_55%_40%/0.26),transparent_62%)]"
                  />
                )}
                {!product?.image ? (
                  <div className="relative">
                    {previewTitle ? (
                      <>
                        <div className="font-mono text-[8.5px] uppercase tracking-[0.22em] text-gold">
                          DrinkBring
                        </div>
                        <div className="display mt-2 text-lg font-medium leading-snug text-cream">
                          {previewTitle}
                        </div>
                        <span
                          aria-hidden
                          className="mx-auto mt-3 block h-px w-8 bg-gradient-to-r from-transparent via-brass to-transparent"
                        />
                      </>
                    ) : (
                      <div className="flex flex-col items-center gap-2 text-cream-faint">
                        <Icons.image className="size-5" />
                        <span className="text-[11px]">Започни да пишеш…</span>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>

              <div aria-hidden className="flex items-center gap-4 px-3 pb-1 pt-2.5 text-cream-muted">
                <Icons.star className="size-4" />
                <Icons.chat className="size-4" />
                <Icons.send className="size-4" />
              </div>

              <div className="px-3 pb-3 pt-1">
                <p className="line-clamp-4 text-[11px] leading-relaxed text-cream-muted">
                  <span className="font-semibold text-cream">drinkbring</span>{" "}
                  {previewBody || previewTitle || "Текстът на публикацията се появява тук."}
                </p>
                <p className="mt-1.5 font-mono text-[10px] uppercase tracking-[0.08em] tabular-nums text-cream-faint">
                  {whenLabel}
                </p>
              </div>
            </div>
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
            <Button size="sm" onClick={submit} disabled={!canSubmit}>
              {submitBusy ? (
                <Icons.loader className="animate-spin" />
              ) : scheduledAt ? (
                <Icons.clock />
              ) : (
                <Icons.pen />
              )}
              {scheduledAt ? "Насрочи" : "Създай чернова"}
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
}
