"use client";

/**
 * "Публикувай видео" — compose a social post FROM a video.
 *
 * Lets the operator (1) browse every generated/uploaded video, (2) upload a new
 * one (straight to Storage via a signed URL, so big files don't hit the
 * serverless body cap), (3) confirm which product the clip is for, (4) write the
 * caption (by hand or with platform-aware AI), and (5) schedule it. The draft
 * lands in the queue and publishes through the existing approval gate — nothing
 * goes out from here.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { useDialogA11y } from "@/components/ui/use-dialog-a11y";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { useJob } from "@/hooks/use-job";
import { eur } from "@/lib/format";
import { productInitials, productTint } from "@/lib/product-thumb";
import { cn } from "@/lib/cn";

const CHANNELS = [
  { value: "instagram", label: "Instagram" },
  { value: "facebook", label: "Facebook" },
  { value: "tiktok", label: "TikTok" },
] as const;

/** Best-practice caption length per platform (from 2026 research), shown as a hint. */
const CHANNEL_HINT: Record<string, number> = {
  instagram: 140,
  facebook: 90,
  tiktok: 120,
};

type LibProduct = {
  name: string;
  image: string | null;
  price: number | null;
  currency: string | null;
  category: string | null;
  brand_name: string | null;
  sku: string | null;
};

type LibVideo = {
  id: string;
  name: string;
  video_url: string | null;
  poster_url: string | null;
  duration_sec: number | null;
  created_at: string;
  uploaded: boolean;
  product: LibProduct | null;
};

type SearchProduct = {
  sku: string | null;
  name: string;
  category: string | null;
  brand_name: string | null;
  description: string | null;
  price: number | null;
  currency: string | null;
  image: string | null;
  url: string | null;
};

function toLibProduct(p: SearchProduct): LibProduct {
  return {
    name: p.name,
    image: p.image,
    price: p.price,
    currency: p.currency,
    category: p.category,
    brand_name: p.brand_name,
    sku: p.sku,
  };
}

/* ---- schedule helpers (local-time, no deps) ---------------------------- */

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}
/** Format a Date as a `datetime-local` value in the user's local time. */
function toLocalInput(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
/** Quick-pick presets, computed off "now" when the modal opens. */
function buildPresets(): { key: string; label: string; value: string }[] {
  const now = new Date();
  const out: { key: string; label: string; value: string }[] = [];

  const evening = new Date(now);
  evening.setHours(19, 0, 0, 0);
  const tonight = evening.getTime() > now.getTime();
  if (!tonight) evening.setDate(evening.getDate() + 1);
  out.push({
    key: "evening",
    label: tonight ? "Довечера 19:00" : "Утре вечер 19:00",
    value: toLocalInput(evening),
  });

  const morning = new Date(now);
  morning.setDate(now.getDate() + 1);
  morning.setHours(9, 0, 0, 0);
  out.push({ key: "morning", label: "Утре 09:00", value: toLocalInput(morning) });

  const sat = new Date(now);
  let add = (6 - sat.getDay() + 7) % 7;
  if (add === 0) add = 7; // always the *upcoming* Saturday, never today
  sat.setDate(now.getDate() + add);
  sat.setHours(11, 0, 0, 0);
  out.push({ key: "weekend", label: "Уикенд 11:00", value: toLocalInput(sat) });

  return out;
}
const BG_DATETIME = new Intl.DateTimeFormat("bg-BG", {
  weekday: "long",
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
});
function scheduleSummary(s: string): string {
  if (!s) return "в следващия свободен слот (опашката на Buffer)";
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return "—";
  return BG_DATETIME.format(d);
}
function defaultCustom(): string {
  const d = new Date();
  d.setHours(d.getHours() + 1, 0, 0, 0);
  return toLocalInput(d);
}

function humanizeError(raw: string | null | undefined): string {
  const msg = (raw ?? "").trim();
  if (/[А-Яа-я]/.test(msg)) return msg;
  if (msg.includes("SUPABASE_SERVICE_ROLE_KEY")) {
    return "Системата още не е настроена докрай. Свържи се с Anchor Media.";
  }
  if (msg.includes("ANTHROPIC_API_KEY")) {
    return "AI ключът липсва — текстът не може да се генерира. Свържи се с Anchor Media.";
  }
  if (msg.includes("caption too long")) {
    return "Текстът е твърде дълъг — съкрати го и опитай пак.";
  }
  if (msg.includes("scheduled_at is in the past")) {
    return "Избраният час вече е минал — избери бъдещ.";
  }
  return "Нещо се обърка. Провери връзката и опитай пак.";
}

export function VideoPostButton() {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Icons.playCircle /> Публикувай видео
      </Button>
      {open ? <VideoComposeModal onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function VideoComposeModal({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [videos, setVideos] = React.useState<LibVideo[] | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [channel, setChannel] = React.useState<string>("instagram");
  const [caption, setCaption] = React.useState("");
  const [scheduledAt, setScheduledAt] = React.useState("");
  const [customTimeOpen, setCustomTimeOpen] = React.useState(false);
  const [isPast, setIsPast] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [attachedProduct, setAttachedProduct] = React.useState<LibProduct | null>(null);
  const [attachOpen, setAttachOpen] = React.useState(false);
  const [captionBusy, setCaptionBusy] = React.useState(false);
  const [captionError, setCaptionError] = React.useState<string | null>(null);
  const [activeJobId, setActiveJobId] = React.useState<string | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const titleId = React.useId();
  const { panelRef, panelProps } = useDialogA11y({ onClose, titleId });
  const presets = React.useMemo(() => buildPresets(), []);

  // The caption arrives via the background job (not the POST response), so it
  // lands even if the operator left and came back. The sidebar cards also expose
  // a "Копирай текста" button, so the result is recoverable with the modal shut.
  useJob(activeJobId, {
    onReady: (result) => {
      const text = (result as { caption?: string } | null)?.caption;
      if (typeof text === "string" && text) setCaption(text);
      setCaptionBusy(false);
      setActiveJobId(null);
    },
    onError: (message) => {
      setCaptionError(humanizeError(message));
      setCaptionBusy(false);
      setActiveJobId(null);
    },
  });

  const loadVideos = React.useCallback(async () => {
    try {
      const res = await fetch("/api/social/videos");
      const data = (await res.json()) as { videos?: LibVideo[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setVideos((data.videos ?? []).filter((v) => v.video_url));
    } catch (e) {
      setLoadError(humanizeError((e as Error).message));
      setVideos([]);
    }
  }, []);

  React.useEffect(() => {
    // One-time library load when the modal opens (async fetch → setState).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadVideos();
  }, [loadVideos]);

  const selected = videos?.find((v) => v.id === selectedId) ?? null;
  // Generated clips carry their product; uploads don't, so the operator can
  // attach one. The attached product wins only when the clip has none.
  const effectiveProduct = selected?.product ?? attachedProduct;

  React.useEffect(() => {
    // Switching clips drops any manually-attached product / open picker.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAttachedProduct(null);
    setAttachOpen(false);
  }, [selectedId]);

  function pickNextSlot() {
    setScheduledAt("");
    setCustomTimeOpen(false);
    setIsPast(false);
  }
  function pickPreset(value: string) {
    setScheduledAt(value);
    setCustomTimeOpen(false);
    setIsPast(false); // presets are always in the future
  }
  function openCustom() {
    setCustomTimeOpen(true);
    setIsPast(false); // default custom time is now + 1h
    if (!scheduledAt) setScheduledAt(defaultCustom());
  }
  function changeCustom(value: string) {
    setScheduledAt(value);
    setIsPast(value !== "" && new Date(value).getTime() < Date.now());
  }

  async function handleUpload(file: File) {
    if (uploading) return;
    setUploading(true);
    setUploadError(null);
    try {
      // 1. mint a signed upload URL
      const r1 = await fetch("/api/social/videos/upload-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filename: file.name }),
      });
      const d1 = (await r1.json()) as {
        jobId?: string;
        path?: string;
        token?: string;
        publicUrl?: string;
        error?: string;
      };
      if (!r1.ok || !d1.token || !d1.path || !d1.jobId || !d1.publicUrl) {
        throw new Error(d1.error ?? "не успяхме да подготвим качването");
      }
      // 2. PUT the file straight to Storage (bypasses the function body cap)
      const sb = getSupabaseBrowserClient();
      const { error: upErr } = await sb.storage
        .from("studio")
        .uploadToSignedUrl(d1.path, d1.token, file, {
          contentType: file.type || "video/mp4",
        });
      if (upErr) throw new Error(upErr.message);
      // 3. register it so it shows in the library
      const r3 = await fetch("/api/social/videos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: d1.jobId, name: file.name, videoUrl: d1.publicUrl }),
      });
      const d3 = (await r3.json()) as { ok?: boolean; error?: string };
      if (!r3.ok || !d3.ok) {
        // Registration failed after the file already landed in Storage — remove
        // the orphan so a retry doesn't leave dangling objects behind.
        await sb.storage.from("studio").remove([d1.path]).catch(() => {});
        throw new Error(d3.error ?? "регистрацията не успя");
      }
      // 4. refresh + auto-select the new clip
      await loadVideos();
      setSelectedId(d1.jobId);
    } catch (e) {
      setUploadError(humanizeError((e as Error).message));
    } finally {
      setUploading(false);
    }
  }

  async function generateCaption() {
    if (!selected || captionBusy) return;
    const jobId = crypto.randomUUID();
    setCaptionBusy(true);
    setCaptionError(null);
    setActiveJobId(jobId);
    try {
      const p = effectiveProduct;
      const res = await fetch("/api/social/caption", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channel,
          product: p
            ? {
                name: p.name,
                category: p.category,
                brand_name: p.brand_name,
                price: p.price,
                currency: p.currency,
              }
            : { name: selected.name },
          job_id: jobId,
        }),
      });
      // The result (caption) arrives via useJob(activeJobId), not this response,
      // so the text lands even if the modal closes mid-flight. We still await the
      // POST to surface an immediate rejection (auth / credits / validation).
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }
    } catch (e) {
      setCaptionError(humanizeError((e as Error).message));
      setCaptionBusy(false);
      setActiveJobId(null);
    }
  }

  async function submit() {
    if (busy || !selected?.video_url || !caption.trim() || isPast) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/social/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channel,
          caption: caption.trim(),
          scheduled_at: scheduledAt ? new Date(scheduledAt).toISOString() : null,
          asset_url: selected.video_url,
          studio_job: selected.id,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      router.refresh();
      onClose();
    } catch (e) {
      setError(humanizeError((e as Error).message));
    } finally {
      setBusy(false);
    }
  }

  const channelLabel = CHANNELS.find((c) => c.value === channel)?.label ?? channel;

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        {...panelProps}
        className="relative w-full max-w-2xl max-h-[90vh] flex flex-col rounded-xl border border-line-strong bg-ink-2 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-line px-5 h-14 shrink-0">
          <div className="flex items-center gap-2">
            <Icons.playCircle className="size-4 text-brass" />
            <h2 id={titleId} className="text-sm font-normal text-cream">
              Публикувай видео
            </h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Затвори"
            className="text-cream-faint hover:text-cream transition-colors cursor-pointer"
          >
            <Icons.x className="size-5" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* 1. Video library */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[11px] uppercase tracking-wider text-cream-faint">
                Избери видео
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
              >
                {uploading ? <Icons.loader className="animate-spin" /> : <Icons.upload />}
                {uploading ? "Качва се…" : "Качи видео"}
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept="video/mp4,video/quicktime,video/webm,video/x-m4v"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleUpload(f);
                  e.target.value = "";
                }}
              />
            </div>

            {uploadError ? (
              <p role="alert" className="mb-2 text-[11px] text-danger">
                {uploadError}
              </p>
            ) : null}

            {videos === null ? (
              <div className="flex items-center gap-2 py-8 justify-center text-xs text-cream-faint">
                <Icons.loader className="size-4 animate-spin text-brass" /> Зареждане…
              </div>
            ) : videos.length === 0 ? (
              <div className="rounded-md border border-dashed border-line bg-surface/40 p-6 text-center text-xs text-cream-faint">
                {loadError
                  ? "Списъкът с видеа не се зареди."
                  : "Още няма видеа. Генерирай във Видео студио или качи файл горе."}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {videos.map((v) => (
                  <VideoTile
                    key={v.id}
                    video={v}
                    selected={v.id === selectedId}
                    onSelect={() => setSelectedId(v.id)}
                  />
                ))}
              </div>
            )}
          </div>

          {/* 2. Product card — which product this clip is for */}
          {selected ? (
            <div>
              <span className="text-[11px] uppercase tracking-wider text-cream-faint block mb-2">
                Продукт
              </span>
              {effectiveProduct ? (
                <ProductCard
                  product={effectiveProduct}
                  onChange={
                    selected.product
                      ? undefined
                      : () => {
                          setAttachedProduct(null);
                          setAttachOpen(true);
                        }
                  }
                />
              ) : attachOpen ? (
                <ProductAttachSearch
                  onPick={(p) => {
                    setAttachedProduct(p);
                    setAttachOpen(false);
                  }}
                  onCancel={() => setAttachOpen(false)}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setAttachOpen(true)}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-line bg-surface/30 px-3 py-3 text-xs text-cream-muted hover:border-line-strong hover:text-cream transition-colors cursor-pointer"
                >
                  <Icons.tag className="size-3.5" /> Свържи продукт към това видео
                </button>
              )}
            </div>
          ) : null}

          {/* 3. Channel */}
          <div>
            <span className="text-[11px] uppercase tracking-wider text-cream-faint block mb-2">
              Канал
            </span>
            <div className="flex flex-wrap gap-2" role="group">
              {CHANNELS.map((c) => (
                <button
                  key={c.value}
                  onClick={() => setChannel(c.value)}
                  aria-pressed={channel === c.value}
                  className={cn(
                    "rounded-md border px-3 py-1.5 text-xs transition-colors cursor-pointer",
                    channel === c.value
                      ? "border-brass/60 bg-brass/10 text-brass"
                      : "border-line bg-surface/40 text-cream-muted hover:border-line-strong",
                  )}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <p className="text-[10.5px] text-cream-faint mt-1.5">
              Постът отива само в канал, който е свързан в Buffer.
            </p>
          </div>

          {/* 4. Caption (+ AI) */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <label className="text-[11px] uppercase tracking-wider text-cream-faint">
                Текст на поста
              </label>
              <Button
                size="sm"
                variant="ghost"
                onClick={generateCaption}
                disabled={!selected || captionBusy}
                title={
                  selected
                    ? `Генерирай текст за ${channelLabel}`
                    : "Първо избери видео"
                }
              >
                {captionBusy ? (
                  <Icons.loader className="animate-spin" />
                ) : (
                  <Icons.sparkles />
                )}
                {captionBusy
                  ? "Пише…"
                  : caption.trim()
                    ? "Пренапиши с AI"
                    : "Напиши с AI"}
              </Button>
            </div>
            <textarea
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder={"Първият ред става заглавие.\nОстаналото е текстът на поста… или натисни „Напиши с AI“."}
              className="w-full h-32 rounded-md border border-line bg-surface/40 p-3 text-xs text-cream leading-relaxed focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60 resize-vertical"
            />
            <div className="flex items-center justify-between gap-2 mt-1">
              <span className="text-[10px] text-cream-faint">
                Препоръчително за {channelLabel}: ~{CHANNEL_HINT[channel]} симв.
              </span>
              <span className="text-[10px] text-cream-faint mono-num">
                {caption.length} симв.
              </span>
            </div>
            {captionError ? (
              <p role="alert" className="mt-1 text-[11px] text-danger">
                {captionError}
              </p>
            ) : null}
          </div>

          {/* 5. Schedule */}
          <div>
            <label className="text-[11px] uppercase tracking-wider text-cream-faint block mb-2">
              Кога да излезе?
            </label>
            <div className="flex flex-wrap gap-2">
              <ChipButton
                active={!customTimeOpen && scheduledAt === ""}
                onClick={pickNextSlot}
              >
                Следващ слот
              </ChipButton>
              {presets.map((p) => (
                <ChipButton
                  key={p.key}
                  active={!customTimeOpen && scheduledAt === p.value}
                  onClick={() => pickPreset(p.value)}
                >
                  {p.label}
                </ChipButton>
              ))}
              <ChipButton active={customTimeOpen} onClick={openCustom}>
                Друг час…
              </ChipButton>
            </div>

            {customTimeOpen ? (
              <input
                type="datetime-local"
                value={scheduledAt}
                onChange={(e) => changeCustom(e.target.value)}
                className="mt-2 rounded-md border border-line bg-surface/40 px-3 py-2 text-xs text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60 [color-scheme:dark]"
              />
            ) : null}

            <div className="mt-2 flex items-center gap-2 rounded-md border border-line bg-surface/30 px-3 py-2 text-[11px] text-cream-muted">
              <Icons.calendar className="size-3.5 text-brass shrink-0" />
              <span>
                Излиза:{" "}
                <span className="text-cream">{scheduleSummary(scheduledAt)}</span>
              </span>
            </div>
            {isPast ? (
              <p role="alert" className="mt-1 text-[11px] text-danger">
                Избраният час вече е минал — избери бъдещ.
              </p>
            ) : null}
          </div>

          {error ? (
            <div
              role="alert"
              className="rounded-md border border-danger/30 bg-danger/5 p-3 text-xs text-cream-muted"
            >
              <Icons.x className="inline size-3.5 mr-1.5 text-danger" />
              {error}
            </div>
          ) : null}
        </div>

        <footer className="border-t border-line px-5 py-3 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className="text-[10.5px] text-cream-faint">
            Създава чернова · публикуването минава през „Одобри“.
          </span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              Откажи
            </Button>
            <Button
              size="sm"
              onClick={submit}
              disabled={busy || !selected || !caption.trim() || isPast}
            >
              {busy ? <Icons.loader className="animate-spin" /> : <Icons.pen />}
              Създай чернова
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
}

function ChipButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "rounded-md border px-3 py-1.5 text-xs transition-colors cursor-pointer",
        active
          ? "border-brass/60 bg-brass/10 text-brass"
          : "border-line bg-surface/40 text-cream-muted hover:border-line-strong",
      )}
    >
      {children}
    </button>
  );
}

function ProductThumb({ product }: { product: LibProduct }) {
  const label = product.name || "··";
  if (product.image) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={product.image}
        alt={label}
        className="size-12 shrink-0 rounded-md border border-line object-cover"
      />
    );
  }
  return (
    <div
      className="grid size-12 shrink-0 place-items-center rounded-md border border-line text-xs font-medium text-cream/90"
      style={{ backgroundColor: productTint(label) }}
    >
      {productInitials(label)}
    </div>
  );
}

function ProductCard({
  product,
  onChange,
}: {
  product: LibProduct;
  onChange?: () => void;
}) {
  const meta = [product.brand_name, product.category].filter(Boolean).join(" · ");
  return (
    <div className="flex items-center gap-3 rounded-lg border border-line bg-surface/40 p-2.5">
      <ProductThumb product={product} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm text-cream">{product.name || "Продукт"}</div>
        <div className="truncate text-[11px] text-cream-faint">{meta || "—"}</div>
      </div>
      <div className="shrink-0 text-right">
        <div className="text-sm text-brass mono-num">{eur(product.price)}</div>
        {onChange ? (
          <button
            type="button"
            onClick={onChange}
            className="text-[10.5px] text-cream-faint underline hover:text-cream cursor-pointer"
          >
            смени
          </button>
        ) : null}
      </div>
    </div>
  );
}

function ProductAttachSearch({
  onPick,
  onCancel,
}: {
  onPick: (p: LibProduct) => void;
  onCancel: () => void;
}) {
  const [q, setQ] = React.useState("");
  const [results, setResults] = React.useState<LibProduct[] | null>(null);
  const [searching, setSearching] = React.useState(false);

  function onQueryChange(value: string) {
    setQ(value);
    if (value.trim().length < 2) {
      setResults(null);
      setSearching(false);
    }
  }

  React.useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/products/search?q=${encodeURIComponent(term)}`);
        const data = (await res.json()) as { products?: SearchProduct[] };
        if (!cancelled) setResults((data.products ?? []).map(toLibProduct));
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q]);

  return (
    <div className="rounded-lg border border-line bg-surface/40 p-2.5">
      <div className="flex items-center gap-2">
        <Icons.search className="size-4 shrink-0 text-cream-faint" />
        <input
          autoFocus
          value={q}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Търси продукт по име, бранд или код…"
          className="w-full bg-transparent text-xs text-cream placeholder:text-cream-faint focus:outline-none"
        />
        {searching ? (
          <Icons.loader className="size-3.5 shrink-0 animate-spin text-brass" />
        ) : null}
        <button
          type="button"
          onClick={onCancel}
          aria-label="Затвори търсенето"
          className="shrink-0 text-cream-faint hover:text-cream cursor-pointer"
        >
          <Icons.x className="size-4" />
        </button>
      </div>

      {results && results.length > 0 ? (
        <ul className="mt-2 max-h-52 space-y-1 overflow-y-auto">
          {results.map((p) => (
            <li key={`${p.sku ?? ""}-${p.name}`}>
              <button
                type="button"
                onClick={() => onPick(p)}
                className="flex w-full items-center gap-2.5 rounded-md border border-transparent p-1.5 text-left hover:border-line hover:bg-ink/40 transition-colors cursor-pointer"
              >
                <ProductThumb product={p} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs text-cream">{p.name}</div>
                  <div className="truncate text-[10.5px] text-cream-faint">
                    {[p.brand_name, p.category].filter(Boolean).join(" · ") || "—"}
                  </div>
                </div>
                <span className="shrink-0 text-xs text-brass mono-num">
                  {eur(p.price)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : q.trim().length >= 2 && !searching ? (
        <p className="mt-2 px-1 py-2 text-[11px] text-cream-faint">
          Няма намерени продукти за „{q.trim()}“.
        </p>
      ) : null}
    </div>
  );
}

function VideoTile({
  video,
  selected,
  onSelect,
}: {
  video: LibVideo;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "group relative aspect-[9/16] overflow-hidden rounded-md border bg-ink text-left transition-colors",
        selected ? "border-brass ring-2 ring-brass/50" : "border-line hover:border-line-strong",
      )}
    >
      {video.poster_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={video.poster_url} alt={video.name} className="size-full object-cover" />
      ) : video.video_url ? (
        <video src={video.video_url} muted preload="metadata" className="size-full object-cover" />
      ) : (
        <div className="grid size-full place-items-center">
          <Icons.playCircle className="size-6 text-cream-faint" />
        </div>
      )}

      {selected ? (
        <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-brass text-ink">
          <Icons.check className="size-3.5" />
        </span>
      ) : null}

      {video.uploaded ? (
        <span className="absolute top-1.5 left-1.5 rounded-full bg-ink/80 backdrop-blur px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-cream">
          качено
        </span>
      ) : null}

      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink/90 to-transparent px-2 py-1.5 text-[10px] leading-tight text-cream line-clamp-2">
        {video.name}
        {video.duration_sec ? ` · ${Math.round(video.duration_sec)}с` : ""}
      </span>
    </button>
  );
}
