"use client";

/**
 * Композитор — the Социални building surface: make one post from media we
 * already have. Four numbered steps, left to right of a live phone preview:
 *
 *   01  Какво публикуваме?  — VIDEO or IMAGE, an explicit mode switch that
 *                             decides the library below, what „Качи" accepts,
 *                             and the preview's aspect ratio (9:16 vs 1:1).
 *   02  Канал
 *   03  Текст (by hand or platform-aware AI)
 *   04  Кога
 *
 * It used to be video-only, which is why stills had no way in: the only route
 * for an image was Студио, and Студио inserts its drafts straight into the work
 * list. Now both media types are first-class here, and the work list (queue.tsx)
 * lives below this on the page instead of inside a cramped sidebar.
 *
 * The draft lands in „Публикации" and publishes through the existing „Одобри"
 * gate — nothing goes out from here.
 *
 * Wires to existing endpoints only — no schema change:
 *   - GET  /api/social/videos                          clips + stills library
 *   - POST /api/social/videos/upload-url               signed upload (video|image)
 *   - POST /api/social/videos                          register an uploaded clip
 *   - GET  /api/products/search                        attach a product
 *   - POST /api/social/caption                         caption (background job)
 *   - POST /api/social/posts                           create the draft
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { useJob } from "@/hooks/use-job";
import { eur } from "@/lib/format";
import { productInitials, productTint } from "@/lib/product-thumb";
import { InstagramIcon, FacebookIcon, TikTokIcon } from "@/components/ui/brand-icons";

const CHANNELS = [
  { value: "instagram", label: "Instagram", icon: InstagramIcon },
  { value: "facebook", label: "Facebook", icon: FacebookIcon },
  { value: "tiktok", label: "TikTok", icon: TikTokIcon },
] as const;

type ChannelValue = (typeof CHANNELS)[number]["value"];

/** Best-practice caption length per platform (2026 research), shown as a hint. */
const CHANNEL_HINT: Record<string, number> = {
  instagram: 140,
  facebook: 90,
  tiktok: 120,
};

/* ── media mode ─────────────────────────────────────────────────────────── */

type MediaKind = "video" | "image";

const MEDIA_MODES = [
  {
    kind: "video" as const,
    icon: Icons.film,
    title: "Видео",
    hint: "Клип от Студио или качен файл",
    accept: "video/mp4,video/quicktime,video/webm,video/x-m4v",
    uploadLabel: "Качи видео",
    libraryLabel: "Клипове",
  },
  {
    kind: "image" as const,
    icon: Icons.image,
    title: "Снимка",
    hint: "Снимка от Студио или качена",
    accept: "image/jpeg,image/png,image/webp",
    uploadLabel: "Качи снимка",
    libraryLabel: "Снимки",
  },
];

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

type LibImage = {
  url: string;
  name: string;
  created_at: string;
};

/**
 * The one asset this post will carry, whichever library it came from. Keeping a
 * single shape here is what lets steps 02-04, the preview and submit() stay
 * media-agnostic.
 */
type Picked = {
  kind: MediaKind;
  /** Library identity for the selected highlight: job id (video) or url (image). */
  sourceId: string;
  /** Goes out as the post's asset_url. */
  url: string;
  posterUrl: string | null;
  /** Links the post to its studio clip (videos only) for the publish thumbnail. */
  studioJob: string | null;
  name: string;
  durationSec: number | null;
  product: LibProduct | null;
};

function pickVideo(v: LibVideo): Picked {
  return {
    kind: "video",
    sourceId: v.id,
    url: v.video_url ?? "",
    posterUrl: v.poster_url,
    studioJob: v.id,
    name: v.product?.name || v.name,
    durationSec: v.duration_sec,
    product: v.product,
  };
}

function pickImage(i: LibImage): Picked {
  return {
    kind: "image",
    sourceId: i.url,
    url: i.url,
    posterUrl: i.url,
    studioJob: null,
    name: i.name,
    durationSec: null,
    product: null,
  };
}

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
/** Quick-pick presets, computed off "now" when the page mounts. */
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
  if (!s) return "веднага след одобрение (Instagram) или в следващия свободен слот (Buffer)";
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return "няма избран час";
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
    return "Системата още не е настроена докрай. Свържи се с човека, който поддържа таблото.";
  }
  if (msg.includes("ANTHROPIC_API_KEY")) {
    return "AI ключът липсва, текстът не може да се генерира. Свържи се с човека, който поддържа таблото.";
  }
  if (msg.toLowerCase().includes("credit")) {
    return "Кредитите не достигат за AI текста. Зареди от Кредити.";
  }
  if (msg.includes("caption too long")) {
    return "Текстът е твърде дълъг, съкрати го и опитай пак.";
  }
  if (msg.includes("scheduled_at is in the past")) {
    return "Избраният час вече е минал, избери бъдещ.";
  }
  return "Нещо се обърка. Провери връзката и опитай пак.";
}

/** Card section eyebrow with the numbered badge. */
function SectionHead({
  num,
  label,
  htmlFor,
  children,
}: {
  num: string;
  label: string;
  /** When set, the label is a real <label> tied to that control (a11y). */
  htmlFor?: string;
  children?: React.ReactNode;
}) {
  const labelClass = "text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint";
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <span className="rounded border border-brass/25 px-1.5 py-px font-mono text-[10px] text-brass">
          {num}
        </span>
        {htmlFor ? (
          <label htmlFor={htmlFor} className={cn(labelClass, "cursor-pointer")}>
            {label}
          </label>
        ) : (
          <span className={labelClass}>{label}</span>
        )}
      </div>
      {children}
    </div>
  );
}

export function Composer({ live }: { live: boolean }) {
  const router = useRouter();
  const [mode, setMode] = React.useState<MediaKind>("video");
  const [videos, setVideos] = React.useState<LibVideo[] | null>(null);
  const [images, setImages] = React.useState<LibImage[] | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [picked, setPicked] = React.useState<Picked | null>(null);
  const [channel, setChannel] = React.useState<ChannelValue>("instagram");
  const [caption, setCaption] = React.useState("");
  const [scheduledAt, setScheduledAt] = React.useState("");
  const [customTimeOpen, setCustomTimeOpen] = React.useState(false);
  const [isPast, setIsPast] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [attachedProduct, setAttachedProduct] = React.useState<LibProduct | null>(null);
  const [attachOpen, setAttachOpen] = React.useState(false);
  const [captionBusy, setCaptionBusy] = React.useState(false);
  const [captionError, setCaptionError] = React.useState<string | null>(null);
  const [activeJobId, setActiveJobId] = React.useState<string | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const presets = React.useMemo(() => buildPresets(), []);
  const activeMode = MEDIA_MODES.find((m) => m.kind === mode) ?? MEDIA_MODES[0];

  // The caption arrives via the background job (not the POST response), so it
  // lands even if the operator navigates away and comes back.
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

  const loadLibrary = React.useCallback(async () => {
    try {
      const res = await fetch("/api/social/videos");
      const data = (await res.json()) as {
        videos?: LibVideo[];
        images?: LibImage[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setVideos((data.videos ?? []).filter((v) => v.video_url));
      // Session uploads are kept: they are not in social_posts until a draft
      // referencing them exists, so a refetch would otherwise drop them.
      setImages((cur) => {
        const fetched = data.images ?? [];
        const known = new Set(fetched.map((i) => i.url));
        const localOnly = (cur ?? []).filter((i) => !known.has(i.url));
        return [...localOnly, ...fetched];
      });
    } catch (e) {
      setLoadError(humanizeError((e as Error).message));
      setVideos([]);
      setImages((cur) => cur ?? []);
    }
  }, []);

  React.useEffect(() => {
    // One-time library load on mount (async fetch → setState).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadLibrary();
  }, [loadLibrary]);

  // Generated clips carry their product; uploads and stills don't, so the
  // operator can attach one. The attached product wins only when there is none.
  const effectiveProduct = picked?.product ?? attachedProduct;

  React.useEffect(() => {
    // Switching assets drops any manually-attached product / open picker.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAttachedProduct(null);
    setAttachOpen(false);
  }, [picked?.sourceId]);

  function switchMode(next: MediaKind) {
    if (next === mode) return;
    setMode(next);
    setPicked(null); // the other library's asset makes no sense here
    setUploadError(null);
  }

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
      // 1. mint a signed upload URL (the route decides video vs image by extension)
      const r1 = await fetch("/api/social/videos/upload-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filename: file.name }),
      });
      const d1 = (await r1.json()) as {
        jobId?: string;
        kind?: MediaKind;
        path?: string;
        token?: string;
        publicUrl?: string;
        error?: string;
      };
      if (!r1.ok || !d1.token || !d1.path || !d1.jobId || !d1.publicUrl || !d1.kind) {
        throw new Error(d1.error ?? "не успяхме да подготвим качването");
      }
      // 2. PUT the file straight to Storage (bypasses the function body cap)
      const sb = getSupabaseBrowserClient();
      const { error: upErr } = await sb.storage
        .from("studio")
        .uploadToSignedUrl(d1.path, d1.token, file, {
          contentType: file.type || (d1.kind === "video" ? "video/mp4" : "image/jpeg"),
        });
      if (upErr) throw new Error(upErr.message);

      if (d1.kind === "image") {
        // A still needs no studio job — its public URL is the asset. Show it at
        // the head of the library and select it straight away.
        const img: LibImage = {
          url: d1.publicUrl,
          name: file.name,
          created_at: new Date().toISOString(),
        };
        setImages((cur) => [img, ...(cur ?? [])]);
        setMode("image");
        setPicked(pickImage(img));
        return;
      }

      // 3. videos: register so the clip shows in the library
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
      await loadLibrary();
      setMode("video");
      setPicked({
        kind: "video",
        sourceId: d1.jobId,
        url: d1.publicUrl,
        posterUrl: null,
        studioJob: d1.jobId,
        name: file.name,
        durationSec: null,
        product: null,
      });
    } catch (e) {
      setUploadError(humanizeError((e as Error).message));
    } finally {
      setUploading(false);
    }
  }

  async function generateCaption() {
    if (!picked || captionBusy) return;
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
            : { name: picked.name },
          job_id: jobId,
        }),
      });
      // The result arrives via useJob(activeJobId), not this response. We still
      // await the POST to surface an immediate rejection (auth / credits / validation).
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
    if (busy || !picked?.url || !caption.trim() || isPast) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/social/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channel,
          caption: caption.trim(),
          scheduled_at: scheduledAt ? new Date(scheduledAt).toISOString() : null,
          asset_url: picked.url,
          studio_job: picked.studioJob,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      router.refresh();
      // Keep the picked asset so the operator can quickly post it to another
      // channel; clear the parts that belong to the just-created draft. This is a
      // persistent surface (unlike the old modal), so also drop any stale
      // caption/upload errors that would otherwise sit next to the success notice.
      setNotice(
        scheduledAt
          ? "Публикацията е насрочена. Виж я в „Публикации“ долу."
          : "Черновата е създадена. Виж я в „Публикации“ долу.",
      );
      setCaption("");
      setScheduledAt("");
      setCustomTimeOpen(false);
      setIsPast(false);
      setCaptionError(null);
      setUploadError(null);
    } catch (e) {
      setError(humanizeError((e as Error).message));
    } finally {
      setBusy(false);
    }
  }

  const activeChannel = CHANNELS.find((c) => c.value === channel) ?? CHANNELS[0];
  const channelLabel = activeChannel.label;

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
    : "следващ свободен слот";

  const canSubmit = !busy && !!picked?.url && caption.trim().length > 0 && !isPast;
  const libraryCount = mode === "video" ? videos?.length : images?.length;
  const libraryLoading = mode === "video" ? videos === null : images === null;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
      {/* ── LEFT · build the post ────────────────────────────────────────── */}
      <section className="flex flex-col gap-3">
        {/* 1. Media */}
        <div className="rounded-xl border border-line bg-surface p-3.5">
          <SectionHead num="01" label="Какво публикуваме?" />

          {/* The mode switch: it decides the library, the upload filter and the
              preview's shape, so it reads as two real choices, not chips. */}
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Вид на публикацията">
            {MEDIA_MODES.map((m) => {
              const on = m.kind === mode;
              const Glyph = m.icon;
              return (
                <button
                  key={m.kind}
                  type="button"
                  onClick={() => switchMode(m.kind)}
                  aria-pressed={on}
                  className={cn(
                    "relative flex items-center gap-3 rounded-xl border p-3 text-left transition-colors cursor-pointer",
                    on
                      ? "border-brass bg-brass/[0.07]"
                      : "border-line-strong bg-surface hover:border-brass/60 hover:bg-surface-2",
                  )}
                >
                  <span
                    className={cn(
                      "grid size-9 shrink-0 place-items-center rounded-lg border",
                      on
                        ? "border-brass/30 bg-brass/10 text-brass"
                        : "border-line bg-surface-2 text-cream-faint",
                    )}
                  >
                    <Glyph className="size-4" />
                  </span>
                  <span className="min-w-0">
                    <span
                      className={cn(
                        "block text-sm font-semibold",
                        on ? "text-brass-strong" : "text-cream",
                      )}
                    >
                      {m.title}
                    </span>
                    <span className="mt-0.5 block text-[10.5px] leading-tight text-cream-faint">
                      {m.hint}
                    </span>
                  </span>
                  {on ? (
                    <span className="absolute right-2 top-2 grid size-4 place-items-center rounded-full bg-brass text-white">
                      <Icons.check className="size-2.5" />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* Library header + the upload control for THIS mode */}
          <div className="mb-2 mt-3.5 flex items-center justify-between gap-3">
            <span className="text-[11px] font-medium text-cream-muted">
              {activeMode.libraryLabel}
              {libraryCount ? (
                <span className="ml-1.5 font-mono tabular-nums text-cream-faint">
                  {libraryCount}
                </span>
              ) : null}
            </span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
            >
              {uploading ? <Icons.loader className="animate-spin" /> : <Icons.upload />}
              {uploading ? "Качва се…" : activeMode.uploadLabel}
            </Button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept={activeMode.accept}
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleUpload(f);
              e.target.value = "";
            }}
          />

          {uploadError ? (
            <p role="alert" className="mb-2 text-[11px] text-danger">
              {uploadError}
            </p>
          ) : null}

          {libraryLoading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-cream-faint">
              <Icons.loader className="size-4 animate-spin text-brass" /> Зареждане…
            </div>
          ) : mode === "video" ? (
            (videos ?? []).length === 0 ? (
              <LibraryEmpty
                text={
                  loadError
                    ? "Списъкът с видеа не се зареди."
                    : "Още няма клипове. Генерирай в Студио или качи файл."
                }
              />
            ) : (
              <div className="grid max-h-[248px] grid-cols-1 gap-2 overflow-y-auto pr-0.5 sm:grid-cols-2">
                {(videos ?? []).map((v) => (
                  <VideoRow
                    key={v.id}
                    video={v}
                    selected={picked?.kind === "video" && picked.sourceId === v.id}
                    onSelect={() => setPicked(pickVideo(v))}
                  />
                ))}
              </div>
            )
          ) : (images ?? []).length === 0 ? (
            <LibraryEmpty
              text={
                loadError
                  ? "Списъкът със снимки не се зареди."
                  : "Още няма снимки. Създай „Публикация“ в Студио или качи своя."
              }
            />
          ) : (
            <div className="grid max-h-[248px] grid-cols-3 gap-2 overflow-y-auto pr-0.5 sm:grid-cols-4">
              {(images ?? []).map((img) => (
                <ImageTile
                  key={img.url}
                  image={img}
                  selected={picked?.kind === "image" && picked.sourceId === img.url}
                  onSelect={() => setPicked(pickImage(img))}
                />
              ))}
            </div>
          )}

          {/* Folded product confirmation / attach */}
          {picked ? (
            effectiveProduct ? (
              <PickedStrip
                product={effectiveProduct}
                duration={picked.durationSec}
                onChange={
                  picked.product
                    ? undefined
                    : () => {
                        setAttachedProduct(null);
                        setAttachOpen(true);
                      }
                }
              />
            ) : attachOpen ? (
              <div className="mt-2.5">
                <ProductAttachSearch
                  onPick={(p) => {
                    setAttachedProduct(p);
                    setAttachOpen(false);
                  }}
                  onCancel={() => setAttachOpen(false)}
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAttachOpen(true)}
                className="mt-2.5 flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong bg-surface px-3 py-2.5 text-xs text-cream-muted transition-colors hover:border-brass hover:text-brass-strong cursor-pointer"
              >
                <Icons.tag className="size-3.5" /> Свържи продукт (помага на AI текста)
              </button>
            )
          ) : null}
        </div>

        {/* 2. Channel */}
        <div className="rounded-xl border border-line bg-surface p-3.5">
          <SectionHead num="02" label="Канал" />
          <div className="flex flex-wrap gap-2" role="group">
            {CHANNELS.map((c) => {
              const on = channel === c.value;
              const Glyph = c.icon;
              return (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => setChannel(c.value)}
                  aria-pressed={on}
                  className={cn(
                    "inline-flex flex-1 items-center justify-center gap-2 rounded-full border px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer",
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
            Instagram излиза директно в профила. Другите канали минават през Buffer.
          </p>
        </div>

        {/* 3. Caption (+ AI) */}
        <div className="rounded-xl border border-line bg-surface p-3.5">
          <SectionHead num="03" label="Текст на поста" htmlFor="post-caption">
            <button
              type="button"
              onClick={generateCaption}
              disabled={!picked || captionBusy}
              title={
                picked ? `Генерирай текст за ${channelLabel}` : "Първо избери видео или снимка"
              }
              className="-my-2 inline-flex items-center gap-1.5 py-2 text-xs font-semibold text-brass transition-colors hover:text-brass-strong disabled:cursor-not-allowed disabled:text-cream-faint cursor-pointer"
            >
              {captionBusy ? (
                <Icons.loader className="size-3.5 animate-spin" />
              ) : (
                <Icons.sparkles className="size-3.5" />
              )}
              {captionBusy ? "Пише…" : caption.trim() ? "Пренапиши с AI" : "Напиши с AI"}
            </button>
          </SectionHead>
          {!picked ? (
            <p className="mb-2 text-[11px] text-cream-faint sm:hidden">
              Първо избери видео или снимка, за да напише AI.
            </p>
          ) : null}
          <textarea
            id="post-caption"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder={
              "Първият ред става заглавие.\nОстаналото е текстът на поста… или натисни „Напиши с AI“."
            }
            className="min-h-[68px] w-full resize-y rounded-lg border border-line-strong bg-surface p-3 text-sm leading-relaxed text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/30"
            rows={2}
          />
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <span className="text-[11px] text-cream-faint">
              Препоръчително за {channelLabel}: ~{CHANNEL_HINT[channel]} симв.
            </span>
            <span className="font-mono text-[11px] tabular-nums text-cream-faint">
              {caption.length} симв.
            </span>
          </div>
          {captionError ? (
            <p role="alert" className="mt-1 text-[11px] text-danger">
              {captionError}
            </p>
          ) : null}
        </div>

        {/* 4. Schedule */}
        <div className="rounded-xl border border-line bg-surface p-3.5">
          <SectionHead num="04" label="Кога да излезе?" />
          <div className="flex flex-wrap gap-2">
            <ChipButton active={!customTimeOpen && scheduledAt === ""} onClick={pickNextSlot}>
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
              className="mt-2 rounded-md border border-line-strong bg-surface px-3 py-2 text-xs tabular-nums text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/30 [color-scheme:light]"
            />
          ) : null}

          <div className="mt-2.5 flex items-center gap-2 text-[11px] text-cream-muted">
            <span className="size-1.5 rounded-full bg-brass" />
            <span>
              Излиза: <span className="text-cream">{scheduleSummary(scheduledAt)}</span>
            </span>
          </div>
          {isPast ? (
            <p role="alert" className="mt-1 text-[11px] text-danger">
              Избраният час вече е минал, избери бъдещ.
            </p>
          ) : null}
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
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface p-3.5">
          <Button onClick={submit} disabled={!canSubmit}>
            {busy ? (
              <Icons.loader className="animate-spin" />
            ) : scheduledAt ? (
              <Icons.clock />
            ) : (
              <Icons.pen />
            )}
            {scheduledAt ? "Насрочи" : "Създай чернова"}
          </Button>
          <span className="flex items-center gap-2 text-[11px] text-cream-faint">
            <span className="size-1.5 rounded-full bg-brass" />
            {live
              ? "На живо · публикуването пак минава през „Одобри“."
              : "Тренировка · нищо не излиза на живо."}
          </span>
        </div>
      </section>

      {/* ── RIGHT · live preview ─────────────────────────────────────────── */}
      <aside className="lg:sticky lg:top-4 lg:self-start">
        <div className="rounded-xl border border-line bg-surface p-4">
          <div className="mb-3 flex items-center justify-center gap-2 text-[11px] uppercase tracking-[0.12em] text-cream-faint">
            <activeChannel.icon className="size-3.5" />
            {activeChannel.label}
            <span className="text-cream-faint/60">·</span>
            <span className="normal-case tracking-normal">
              {mode === "video" ? "9:16" : "1:1"}
            </span>
          </div>
          <div className="mx-auto w-full max-w-[264px] overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-xl">
            <div className="flex items-center gap-2.5 border-b border-line px-3 py-2.5">
              <span className="display grid size-7 place-items-center rounded-full bg-brass text-[13px] font-medium text-white">
                D
              </span>
              <div className="min-w-0">
                <div className="text-xs font-medium text-cream">drinkbring</div>
                <div className="font-mono text-[10px] text-cream-faint">Sofia · спонсорирано</div>
              </div>
            </div>

            {/* The frame matches the real deliverable: a story-shaped clip or a
                square still — so what you approve is what goes out. */}
            <div
              className={cn(
                "relative overflow-hidden bg-ink",
                mode === "video" ? "aspect-[9/16]" : "aspect-square",
              )}
            >
              {picked?.kind === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={picked.url} alt={picked.name} className="size-full object-cover" />
              ) : picked?.posterUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={picked.posterUrl} alt={picked.name} className="size-full object-cover" />
              ) : picked?.url ? (
                <video src={picked.url} muted preload="metadata" className="size-full object-cover" />
              ) : (
                <div className="grid size-full place-items-center px-5 text-center">
                  <div className="flex flex-col items-center gap-2 text-cream-faint">
                    <activeMode.icon className="size-6" />
                    <span className="text-[11px]">
                      {mode === "video" ? "Избери видео…" : "Избери снимка…"}
                    </span>
                  </div>
                </div>
              )}
              {picked?.kind === "video" ? (
                <span className="absolute bottom-2 left-2 grid size-7 place-items-center rounded-full bg-ink/70 text-cream backdrop-blur">
                  <Icons.playCircle className="size-4" />
                </span>
              ) : null}
            </div>

            <div aria-hidden className="flex items-center gap-4 px-3 pb-1 pt-2.5 text-cream-muted">
              <Icons.star className="size-4" />
              <Icons.chat className="size-4" />
              <Icons.send className="size-4" />
            </div>

            <div className="px-3 pb-3 pt-1">
              <p className="line-clamp-3 text-[11px] leading-relaxed text-cream-muted">
                <span className="font-semibold text-cream">drinkbring</span>{" "}
                {previewBody || previewTitle || "Текстът на публикацията се появява тук."}
              </p>
              <p className="mt-1.5 font-mono text-[10px] uppercase tracking-[0.08em] tabular-nums text-cream-faint">
                {whenLabel}
              </p>
            </div>
          </div>

          {picked ? (
            <p className="mt-3 truncate text-center text-[11px] text-cream-faint" title={picked.name}>
              {picked.name}
              {picked.durationSec ? ` · ${Math.round(picked.durationSec)}с` : ""}
            </p>
          ) : null}
        </div>
      </aside>
    </div>
  );
}

/* ---- helpers ----------------------------------------------------------- */

function LibraryEmpty({ text }: { text: string }) {
  return (
    <div className="rounded-lg border border-dashed border-line-strong bg-ink p-6 text-center text-xs text-cream-faint">
      {text}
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
        "inline-flex min-h-10 items-center rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer sm:min-h-0",
        active
          ? "border-brass/50 bg-brass/10 text-brass-strong"
          : "border-line-strong bg-surface text-cream-muted hover:border-brass hover:text-brass-strong",
      )}
    >
      {children}
    </button>
  );
}

/** Small poster thumbnail for a clip row (poster image, else video, else glyph). */
function PosterThumb({ video, big }: { video: LibVideo; big?: boolean }) {
  return (
    <div
      className={cn(
        "relative shrink-0 overflow-hidden rounded-md bg-ink shadow-[inset_0_0_0_1px_rgba(0,0,0,0.06)]",
        big ? "h-14 w-[34px]" : "h-[50px] w-[30px]",
      )}
    >
      {video.poster_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={video.poster_url} alt="" className="size-full object-cover" />
      ) : video.video_url ? (
        <video src={video.video_url} muted preload="metadata" className="size-full object-cover" />
      ) : (
        <div className="grid size-full place-items-center">
          <Icons.playCircle className="size-4 text-cream-faint" />
        </div>
      )}
      {video.duration_sec ? (
        <span className="absolute inset-x-0 bottom-0.5 mx-auto w-fit rounded bg-ink/80 px-1 py-px font-mono text-[8px] font-semibold text-cream backdrop-blur">
          {Math.round(video.duration_sec)}с
        </span>
      ) : null}
    </div>
  );
}

/** One clip in the library list — a product row with a small poster. */
function VideoRow({
  video,
  selected,
  onSelect,
}: {
  video: LibVideo;
  selected: boolean;
  onSelect: () => void;
}) {
  const p = video.product;
  const name = p?.name || video.name;
  const sub = p
    ? [p.brand_name, p.category].filter(Boolean).join(" · ").toUpperCase() || "ПРОДУКТ"
    : "БЕЗ ПРОДУКТ";

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "group relative flex items-center gap-2.5 rounded-xl border p-2 pl-2 text-left transition-colors cursor-pointer",
        selected
          ? "border-brass/45 bg-brass/[0.06] shadow-[inset_3px_0_0_var(--color-brass)]"
          : "border-line bg-surface hover:bg-surface-2",
      )}
    >
      <PosterThumb video={video} big={selected} />
      <div className="min-w-0 flex-1">
        <div
          className={cn(
            "truncate text-[12.5px] font-semibold leading-tight",
            selected ? "text-brass-strong" : video.product ? "text-cream" : "text-cream-muted",
          )}
        >
          {name}
        </div>
        <div className="mt-0.5 truncate font-mono text-[9.5px] tracking-[0.02em] text-cream-faint">
          {sub}
        </div>
      </div>
      {p ? (
        <span
          className={cn(
            "shrink-0 font-mono text-[12px] font-semibold tabular-nums",
            selected ? "pr-4 text-brass-strong" : "text-cream",
          )}
        >
          {eur(p.price)}
        </span>
      ) : video.uploaded ? (
        <span className="shrink-0 font-mono text-[9px] uppercase tracking-[0.08em] text-success">
          качено
        </span>
      ) : null}
      {selected ? (
        <span className="absolute right-1.5 top-1.5 grid size-[17px] place-items-center rounded-full bg-brass text-white">
          <Icons.check className="size-2.5" />
        </span>
      ) : null}
    </button>
  );
}

/** One still in the library grid — square thumb, name on hover/selection. */
function ImageTile({
  image,
  selected,
  onSelect,
}: {
  image: LibImage;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      title={image.name}
      className={cn(
        "relative aspect-square overflow-hidden rounded-lg border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
        selected ? "border-brass ring-2 ring-brass/30" : "border-line hover:border-brass/60",
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={image.url} alt={image.name} className="size-full object-cover" />
      {selected ? (
        <span className="absolute right-1 top-1 grid size-[17px] place-items-center rounded-full bg-brass text-white">
          <Icons.check className="size-2.5" />
        </span>
      ) : null}
    </button>
  );
}

/** Folded "Избран продукт" confirmation strip below the library. */
function PickedStrip({
  product,
  duration,
  onChange,
}: {
  product: LibProduct;
  duration: number | null;
  onChange?: () => void;
}) {
  const meta = [product.category, duration ? `${Math.round(duration)}с` : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="mt-2.5 flex items-center gap-2.5 rounded-lg border border-brass/20 bg-brass/[0.05] p-2.5">
      {product.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={product.image}
          alt=""
          className="size-8 shrink-0 rounded-md border border-brass/20 object-cover"
        />
      ) : (
        <span
          className="grid size-8 shrink-0 place-items-center rounded-md text-[10px] font-semibold text-white"
          style={{ background: productTint(product.name || "··") }}
        >
          {productInitials(product.name || "··")}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="font-mono text-[9px] uppercase tracking-[0.12em] text-brass">
          Избран продукт
        </div>
        <div className="truncate text-[12px] font-medium text-cream">
          {[product.name, meta].filter(Boolean).join(" · ")}
        </div>
      </div>
      <span className="shrink-0 text-right">
        <span className="block font-mono text-[12px] font-semibold tabular-nums text-brass-strong">
          {eur(product.price)}
        </span>
        {onChange ? (
          <button
            type="button"
            onClick={onChange}
            className="-m-3 inline-block p-3 text-[10px] text-cream-faint underline hover:text-cream cursor-pointer"
          >
            смени
          </button>
        ) : null}
      </span>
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
    <div className="rounded-lg border border-line-strong bg-surface p-2.5">
      <div className="flex items-center gap-2 rounded-md border border-line-strong bg-surface px-2 focus-within:border-brass">
        <Icons.search className="size-4 shrink-0 text-cream-faint" />
        <input
          autoFocus
          value={q}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Търси продукт по име, бранд или код…"
          className="h-9 w-full bg-transparent text-xs text-cream placeholder:text-cream-faint focus:outline-none"
        />
        {searching ? <Icons.loader className="size-3.5 shrink-0 animate-spin text-brass" /> : null}
        <button
          type="button"
          onClick={onCancel}
          aria-label="Затвори търсенето"
          className="-my-2 -mr-2 shrink-0 p-2.5 text-cream-faint hover:text-cream cursor-pointer"
        >
          <Icons.x className="size-4" />
        </button>
      </div>

      {results && results.length > 0 ? (
        <ul className="mt-2 max-h-44 space-y-1 overflow-y-auto">
          {results.map((p) => (
            <li key={`${p.sku ?? ""}-${p.name}`}>
              <button
                type="button"
                onClick={() => onPick(p)}
                className="flex w-full items-center gap-2.5 rounded-md border border-transparent p-1.5 text-left transition-colors hover:border-line hover:bg-surface-2 cursor-pointer"
              >
                {p.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={p.image}
                    alt=""
                    className="size-9 shrink-0 rounded border border-line object-cover"
                  />
                ) : (
                  <span
                    className="grid size-9 shrink-0 place-items-center rounded text-[10px] font-semibold text-white"
                    style={{ background: productTint(p.name || "··") }}
                  >
                    {productInitials(p.name || "··")}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs text-cream">{p.name}</div>
                  <div className="truncate text-[10.5px] text-cream-faint">
                    {[p.brand_name, p.category].filter(Boolean).join(" · ") || "—"}
                  </div>
                </div>
                <span className="shrink-0 font-mono text-xs tabular-nums text-brass">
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
