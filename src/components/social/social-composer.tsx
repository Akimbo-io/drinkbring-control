"use client";

/**
 * Composer-first Социални page: a single writing surface (channels → attached
 * product → caption with AI write/rewrite → suggested hashtags → schedule) with
 * a live phone preview and the post queue beside it.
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
import { EmptyState } from "@/components/ui/empty";
import { PostCard, type PostCardData } from "@/components/social/post-card";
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
    return "Системата още не е настроена докрай. Свържи се с Anchor Media.";
  if (msg.toLowerCase().includes("credit"))
    return "Кредитите не достигат за AI текста. Зареди от Кредити.";
  if (msg.includes("caption too long"))
    return "Текстът е твърде дълъг — съкрати го и опитай пак.";
  if (msg.includes("scheduled_at is in the past"))
    return "Избраният час вече е минал — избери бъдещ.";
  return "Нещо не се получи. Провери връзката и опитай пак.";
}

/** A product field → a clean hashtag (keeps Cyrillic/Latin/digits, drops the rest). */
function tagify(s: string): string {
  const core = s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  return core ? `#${core}` : "";
}

export function SocialComposer({
  posts,
  live,
}: {
  posts: PostCardData[];
  live: boolean;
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
  const [notice, setNotice] = React.useState<string | null>(null);

  const captionLabelId = React.useId();
  const channelLabelId = React.useId();
  const productLabelId = React.useId();
  const scheduleId = React.useId();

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
    setNotice(null);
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
    setNotice(null);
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
        setNotice(
          attempted.length > 1
            ? `${attempted.length} ${scheduled_at ? "поста са насрочени" : "чернови са създадени"}.`
            : scheduled_at
              ? "Публикацията е насрочена."
              : "Черновата е създадена.",
        );
        setCaption("");
        setProduct(null);
        setScheduledAt("");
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

  const ready = posts.filter((p) => p.status === "scheduled").length;
  const drafts = posts.filter((p) => p.status === "drafted").length;
  const canSubmit =
    !submitBusy &&
    !aiBusy &&
    caption.trim().length > 0 &&
    caption.trim().length <= CAPTION_MAX &&
    channels.length > 0;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      {/* ── LEFT · writing surface ───────────────────────────────────────── */}
      <section className="space-y-4">
        {/* Channels */}
        <div className="rounded-xl border border-line bg-surface p-4">
          <span
            id={channelLabelId}
            className="mb-3 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint"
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
                    "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer",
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
          <p className="mt-2.5 text-[11px] text-cream-faint">
            Една чернова се създава за всеки избран канал.
          </p>
        </div>

        {/* Attached product */}
        <div className="rounded-xl border border-line bg-surface p-4">
          <span
            id={productLabelId}
            className="mb-3 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint"
          >
            Прикачен продукт
          </span>
          {product ? (
            <div className="flex items-center gap-3">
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
        <div className="rounded-xl border border-line bg-surface p-4">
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
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-brass transition-colors hover:text-brass-strong disabled:cursor-not-allowed disabled:text-cream-faint cursor-pointer"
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
            ref={captionRef}
            id={`${captionLabelId}-ta`}
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            disabled={aiBusy}
            rows={8}
            placeholder={"Първият ред става заглавие.\nОстаналото е текстът на поста…"}
            className="min-h-44 w-full resize-y rounded-lg border border-line-strong bg-surface p-3.5 text-sm leading-relaxed text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/30 disabled:opacity-60"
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
        <div className="rounded-xl border border-line bg-surface p-4">
          <span className="mb-3 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint">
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
                    "rounded-full border px-3 py-1 text-xs transition-colors cursor-pointer",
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
          <p className="mt-2.5 text-[11px] text-cream-faint">
            {product
              ? "Подсказани от прикачения продукт. AI текстът също добавя точни хаштагове."
              : "Прикачи продукт за хаштагове по марка и категория."}
          </p>
        </div>

        {/* Schedule */}
        <div className="rounded-xl border border-line bg-surface p-4">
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

        {notice ? (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-success/30 bg-success/5 p-3 text-xs text-cream-muted"
          >
            <Icons.check className="size-3.5 shrink-0 text-success" />
            {notice}
          </div>
        ) : null}
        {error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/5 p-3 text-xs text-cream-muted"
          >
            <Icons.x className="mt-0.5 size-3.5 shrink-0 text-danger" />
            {error}
          </div>
        ) : null}

        {/* Action bar */}
        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <Button onClick={submit} disabled={!canSubmit}>
            {submitBusy ? (
              <Icons.loader className="animate-spin" />
            ) : scheduledAt ? (
              <Icons.clock />
            ) : (
              <Icons.pen />
            )}
            {scheduledAt ? "Насрочи" : "Създай чернова"}
          </Button>
          <span className="text-[11px] text-cream-faint">
            {live
              ? "На живо · публикуването пак минава през „Одобри“ на картата."
              : "Тренировка · нищо не излиза. Публикуването минава през „Одобри“."}
          </span>
        </div>
      </section>

      {/* ── RIGHT · preview + queue ──────────────────────────────────────── */}
      <aside className="space-y-5">
        {/* Live phone preview */}
        <div className="rounded-xl border border-line bg-surface p-4">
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
        </div>

        {/* Queue */}
        <div className="rounded-xl border border-line bg-surface p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="display text-sm font-medium text-cream">Опашка</h2>
            <span className="font-mono text-[11px] text-cream-faint tabular-nums">
              {ready} насрочени · {drafts} чернови
            </span>
          </div>
          {posts.length === 0 ? (
            <EmptyState
              icon={Icons.sparkles}
              title="Все още няма публикации"
              description="Напиши пост вляво — ще се появи тук."
            />
          ) : (
            <div className="max-h-[560px] space-y-3 overflow-y-auto pr-1">
              {posts.map((post) => (
                <PostCard key={post.id} post={post} live={live} />
              ))}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
