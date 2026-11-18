"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { ModeBadge } from "@/components/ui/mode-badge";
import { useDialogA11y } from "@/components/ui/use-dialog-a11y";
import { useJob } from "@/hooks/use-job";

type PreviewResponse = {
  cloudcart_id: number;
  name: string;
  url: string;
  category: string | null;
  category_word: string | null;
  ai_description: string;
  ai_subheading: string | null;
  ai_enriched_at: string | null;
  cloudcart_pushed_at: string | null;
  shop_name_live: string | null;
  shop_description_live: string | null;
  shop_subheading_live: string | null;
  shop_description_live_error: string | null;
  /** Category-led title/subheading the modal prefills the fields with. */
  recommended_title: string | null;
  recommended_subheading: string | null;
  image_url: string | null;
  price: number | null;
};

type CommitResponse = {
  ok: boolean;
  dry_run: boolean;
  reason?: string;
  previous_text?: string;
  pushed_text?: string;
  http_status?: number;
  error?: string | null;
  message?: string;
  log_id?: number;
};

type Phase = "loading" | "ready" | "error";

/** One stop on the review conveyor. PushPanelProduct satisfies this. */
export type PushQueueItem = {
  cloudcart_id: number;
  name: string;
  url: string;
};

const TITLE_ID = "push-review-title";

/** One-tap rewrite intents for the "Подобри с AI" bar — they fill the hint and
 *  fire the refine immediately, so the operator skips the typing for the common
 *  asks. The free-text field stays for anything bespoke. */
const QUICK_HINTS = [
  "по-кратко",
  "наблегни на подаръка",
  "по-топъл тон",
  "повече факти",
];

/** True when a (possibly HTML) description has no visible text — so an empty
 *  string, whitespace, or "<p></p>" all count as "no current description". */
function htmlIsEmpty(html: string | null): boolean {
  if (!html) return true;
  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;/gi, " ").trim().length === 0;
}

/** Visible text of an HTML snippet — for showing the shop's current subheading
 *  as one plain line regardless of how it was formatted in admin. */
function htmlToText(html: string | null): string {
  if (!html) return "";
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A quiet "сега: <current shop value>" reference under a short field. Shown
 *  only when the shop has a value AND it differs from what's in the editor, so
 *  it stays a useful before/after hint rather than constant noise. */
function NowLine({
  value,
  compareTo,
}: {
  value: string | null;
  compareTo: string;
}) {
  const v = (value ?? "").trim();
  if (!v) return null;
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();
  if (norm(v) === norm(compareTo)) return null;
  return (
    <span className="flex items-baseline gap-1.5 pl-0.5 text-[11.5px] text-cream-faint">
      <span className="text-[9.5px] font-semibold uppercase tracking-[0.12em] opacity-80">
        сега
      </span>
      <em className="not-italic text-cream-muted">{v}</em>
    </span>
  );
}

export function PushModal({
  queue,
  index,
  liveEnabled,
  onNavigate,
  onClose,
}: {
  /** The filtered/ordered queue the operator is reviewing. */
  queue: PushQueueItem[];
  /** Position in `queue` of the product currently on screen. */
  index: number;
  liveEnabled: boolean;
  onNavigate: (index: number) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const current = queue[index];
  const cloudcartId = current?.cloudcart_id;
  const hasPrev = index > 0;
  const hasNext = index < queue.length - 1;

  const [phase, setPhase] = React.useState<Phase>("loading");
  const [preview, setPreview] = React.useState<PreviewResponse | null>(null);
  const [editedText, setEditedText] = React.useState<string>("");
  // The storefront subheading pushed alongside the description. Prefilled from
  // the AI value, falling back to the shop's current line so the field always
  // shows what the subheading will be; empty means "leave the shop's
  // subheading untouched".
  const [editedSubheading, setEditedSubheading] = React.useState<string>("");
  // The product title pushed alongside — prefilled with the category-led
  // recommendation. Empty/unchanged means "leave the shop's title untouched".
  const [editedTitle, setEditedTitle] = React.useState<string>("");
  const [commitResult, setCommitResult] = React.useState<CommitResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  // Set after approving the LAST item in the queue — shows the completion view.
  const [done, setDone] = React.useState(false);
  // "Подобри с AI": refining = call in flight; preRefine holds the text from
  // before the rewrite so the operator is one click from undoing it.
  const [refining, setRefining] = React.useState(false);
  const [preRefine, setPreRefine] = React.useState<string | null>(null);
  const [refineError, setRefineError] = React.useState<string | null>(null);
  // Background-job id for the in-flight "Подобри с AI" rewrite. The result
  // arrives via useJob (not the POST response), so the rewrite survives the
  // operator navigating away — the global tray keeps showing it meanwhile.
  const [activeJobId, setActiveJobId] = React.useState<string | null>(null);
  // What the operator wants changed ("по-кратко", "наблегни на подаръка"). Sent
  // to the AI and logged. Optional — blank means a general polish.
  const [hint, setHint] = React.useState("");

  const { panelRef, panelProps } = useDialogA11y({ onClose, titleId: TITLE_ID });

  // When the conveyor moves to a new product, reset during render (React's
  // documented pattern for prop-derived state) so stale text/results never
  // flash on the next product.
  const [loadedId, setLoadedId] = React.useState(cloudcartId);
  if (loadedId !== cloudcartId) {
    setLoadedId(cloudcartId);
    setPhase("loading");
    setPreview(null);
    setEditedText("");
    setEditedSubheading("");
    setEditedTitle("");
    setCommitResult(null);
    setError(null);
    setRefining(false);
    setPreRefine(null);
    setRefineError(null);
    setActiveJobId(null);
    setHint("");
  }

  // Load preview per product; re-runs when the conveyor moves.
  React.useEffect(() => {
    if (cloudcartId == null) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/cloudcart/push/preview", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cloudcart_id: cloudcartId }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as PreviewResponse;
        if (cancelled) return;
        setPreview(data);
        setEditedText(data.ai_description ?? "");
        // Prefer the category-led recommendation (the shop's existing house
        // subheading with the category word guaranteed in front) so we don't
        // degrade a good human line. Fall back to the stored AI value, then the
        // shop's current line, so the field always shows what will be pushed.
        setEditedSubheading(
          data.recommended_subheading ??
            data.ai_subheading ??
            htmlToText(data.shop_subheading_live),
        );
        // Title led with its category word; fall back to the live/known name.
        setEditedTitle(
          data.recommended_title ?? data.shop_name_live ?? data.name ?? "",
        );
        setPhase("ready");
      } catch (e) {
        if (!cancelled) {
          setError((e as Error).message);
          setPhase("error");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cloudcartId]);

  // ←/→ move the conveyor — but never while the operator is typing in a
  // text field, and never mid-commit.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const t = e.target;
      if (
        t instanceof HTMLTextAreaElement ||
        t instanceof HTMLInputElement ||
        (t instanceof HTMLElement && t.isContentEditable)
      ) {
        return;
      }
      if (busy || done || refining) return;
      if (e.key === "ArrowLeft" && hasPrev) {
        e.preventDefault();
        onNavigate(index - 1);
      } else if (e.key === "ArrowRight" && hasNext) {
        e.preventDefault();
        onNavigate(index + 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, done, refining, hasPrev, hasNext, index, onNavigate]);

  // Re-pull the live shop state (keeps the operator's edited text). Used when a
  // live commit is refused because the shop changed since the preview.
  const reloadPreview = async () => {
    setPhase("loading");
    try {
      const res = await fetch("/api/cloudcart/push/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cloudcart_id: cloudcartId }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as PreviewResponse;
      setPreview(data);
      setPhase("ready");
    } catch (e) {
      setError((e as Error).message);
      setPhase("error");
    }
  };

  const callCommit = async (dryRun: boolean) => {
    if (busy) return;
    setBusy(true);
    setCommitResult(null);
    try {
      const res = await fetch("/api/cloudcart/push/commit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          cloudcart_id: cloudcartId,
          text: editedText,
          subheading: editedSubheading,
          title: editedTitle,
          confirmed: true,
          dry_run: dryRun,
          // Preview-proof: prove we approved against the text the shop shows now.
          previous_seen: preview?.shop_description_live ?? "",
        }),
      });
      const data = (await res.json()) as CommitResponse;
      if (!dryRun && data.ok) {
        // Approved (live push, or training approval when live is off). Refresh
        // so the panel behind the modal drops a live-pushed row / shows the
        // "Одобрено" stamp; the conveyor itself runs on a snapshot taken at
        // review start, so indices can't shift mid-review.
        router.refresh();
        if (hasNext) {
          // Conveyor: straight to the next product. The footer button that
          // held focus unmounts during loading — park focus on the panel so
          // it stays inside the dialog (and Enter can't chain-approve).
          panelRef.current?.focus();
          onNavigate(index + 1);
        } else {
          setCommitResult(data);
          setDone(true);
        }
      } else {
        setCommitResult(data);
        if (res.status === 409 || res.status === 428) {
          // Shop changed since the preview (or none loaded) — refresh the
          // "current" pane so the operator reviews the real state before retrying.
          await reloadPreview();
        }
      }
    } catch (e) {
      setError((e as Error).message);
      setPhase("error");
    } finally {
      setBusy(false);
    }
  };

  // "Подобри с AI": rewrite the CURRENT editor text into an improved version.
  // The server logs the before→after on generation (learning data on /log); we
  // stash the pre-rewrite text locally so the operator can undo in one click.
  //
  // The rewrite runs as a background job: we mint an id, POST it, and read the
  // RESULT from useJob (below) rather than the POST response, so the work
  // survives the operator navigating away (the global tray keeps it visible).
  // The POST is still awaited only to surface an immediate rejection (bad
  // input, no credits) before the job ever runs.
  //
  // `overrideHint` is set by the one-tap quick chips; otherwise the free-text
  // hint field is used.
  const refine = async (overrideHint?: string) => {
    if (refining || busy) return;
    const base = editedText;
    if (base.trim().length === 0) return;
    const effectiveHint = (overrideHint ?? hint).trim();
    if (overrideHint != null) setHint(overrideHint); // reflect the chip in the field
    const jobId = crypto.randomUUID();
    setRefining(true);
    setRefineError(null);
    setPreRefine(base);
    setActiveJobId(jobId);
    try {
      const res = await fetch("/api/catalog/refine", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          cloudcart_id: cloudcartId,
          text: base,
          hint: effectiveHint || undefined,
          job_id: jobId,
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      // Success: the result lands via useJob (status === "ready"), which applies
      // it to the editor and clears the busy state. Nothing to do here.
    } catch (e) {
      setRefineError((e as Error).message);
      setPreRefine(null);
      setRefining(false);
      setActiveJobId(null);
    }
  };

  // The rewrite arrives here, not on the POST response: when the job is ready,
  // apply result.description to the editor and clear the in-flight state. On a
  // failed job, surface the error and reset. Survives navigating away.
  useJob(activeJobId, {
    onReady: (result) => {
      const description = (result as { description?: string } | null)?.description;
      if (typeof description === "string") setEditedText(description);
      setRefining(false);
      setActiveJobId(null);
    },
    onError: (message) => {
      setRefineError(message || "Подобряването не успя.");
      setPreRefine(null);
      setRefining(false);
      setActiveJobId(null);
    },
  });

  if (!current) return null;

  const navPrevDisabled = !hasPrev || busy || done || refining;
  const navNextDisabled = !hasNext || busy || done || refining;
  // Position progress through the review queue (1-based on the current item).
  const reviewed = index + 1;
  const progressPct = Math.round((reviewed / Math.max(1, queue.length)) * 100);
  const canAct = !busy && !refining && editedText.trim().length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center gap-1 bg-ink/80 p-2 backdrop-blur-sm sm:gap-3 sm:p-4"
      onClick={onClose}
    >
      {/* Left navigation arrow — sits outside the modal panel */}
      <button
        className={cn(
          "size-9 flex-none rounded-full border border-line-strong/70 bg-ink-2/90 backdrop-blur-sm sm:size-12",
          "hidden items-center justify-center text-cream-faint transition-all cursor-pointer sm:flex",
          navPrevDisabled
            ? "cursor-not-allowed opacity-20"
            : "hover:border-line-strong hover:text-cream",
        )}
        onClick={(e) => {
          e.stopPropagation();
          if (!navPrevDisabled) onNavigate(index - 1);
        }}
        aria-label="Предишен продукт"
        aria-disabled={navPrevDisabled}
      >
        <Icons.chevronLeft className="size-5 sm:size-7" />
      </button>

      {/* Modal panel */}
      <div
        ref={panelRef}
        {...panelProps}
        tabIndex={-1}
        className="relative flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line-strong bg-ink-2 shadow-2xl outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ── Header: thumbnail · name · position · mode · close ───────────── */}
        <header className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3 sm:px-5">
          <div className="size-11 shrink-0 overflow-hidden rounded-xl border border-line bg-surface-2 flex items-center justify-center">
            {preview?.image_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview.image_url} alt="" className="size-11 object-cover" />
            ) : (
              <Icons.sparkles className="size-4 text-brass" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div
              id={TITLE_ID}
              className="truncate text-[15px] font-medium leading-snug text-cream"
            >
              {done ? "Прегледът завърши" : current.name}
            </div>
            <div className="mt-0.5 flex items-center gap-2 text-[11px] text-cream-faint mono-num">
              {done ? (
                <span>Опашката е обработена</span>
              ) : (
                <>
                  <span>CloudCart #{cloudcartId}</span>
                  {preview?.price != null && (
                    <>
                      <span className="opacity-40">·</span>
                      <span className="whitespace-nowrap text-brass">
                        {preview.price.toFixed(2)} EUR
                      </span>
                    </>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Compact queue position — folded in from the old progress band. */}
          {!done ? (
            <span
              className="hidden shrink-0 text-[12px] text-cream-muted mono-num sm:inline"
              aria-live="polite"
            >
              <b className="font-semibold text-cream">{reviewed}</b> / {queue.length}
            </span>
          ) : null}

          <ModeBadge live={liveEnabled} />

          {/* Mobile prev/next — the desktop side arrows are hidden below sm. */}
          {!done ? (
            <div className="-my-1 flex items-center gap-1 sm:hidden">
              <button
                type="button"
                onClick={() => {
                  if (!navPrevDisabled) onNavigate(index - 1);
                }}
                aria-label="Предишен продукт"
                aria-disabled={navPrevDisabled}
                className={cn(
                  "grid size-9 place-items-center rounded-md border border-line text-cream-faint",
                  navPrevDisabled
                    ? "cursor-not-allowed opacity-30"
                    : "hover:border-line-strong hover:text-cream",
                )}
              >
                <Icons.chevronLeft className="size-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!navNextDisabled) onNavigate(index + 1);
                }}
                aria-label="Следващ продукт"
                aria-disabled={navNextDisabled}
                className={cn(
                  "grid size-9 place-items-center rounded-md border border-line text-cream-faint",
                  navNextDisabled
                    ? "cursor-not-allowed opacity-30"
                    : "hover:border-line-strong hover:text-cream",
                )}
              >
                <Icons.chevronRight className="size-4" />
              </button>
            </div>
          ) : null}

          <button
            onClick={onClose}
            aria-label="Затвори"
            className="-m-2 grid size-10 place-items-center text-cream-faint transition-colors hover:text-cream cursor-pointer"
          >
            <Icons.x className="size-5" />
          </button>
        </header>

        {/* ── Thin progress rail ───────────────────────────────────────────── */}
        {!done ? (
          <div className="h-1 shrink-0 overflow-hidden bg-surface-3">
            <div
              className="h-full bg-gradient-to-r from-brass to-brass-glow transition-[width] duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        ) : null}

        {/* ── Slim mode note (replaces the full-width banner) ──────────────── */}
        {!done ? (
          <div
            className={cn(
              "flex shrink-0 items-center gap-2 border-b border-line px-4 py-2 text-[11.5px] text-cream-muted sm:px-5",
              liveEnabled ? "bg-success/5" : "bg-surface-2",
            )}
          >
            {liveEnabled ? (
              <>
                <Icons.check className="size-3.5 shrink-0 text-success" aria-hidden />
                Одобрените промени се качват веднага в drinkbring.com.
              </>
            ) : (
              <>
                <Icons.shield className="size-3.5 shrink-0 text-brass" aria-hidden />
                Тренировъчен режим: одобренията се записват в дневника, магазинът
                не се променя.
              </>
            )}
          </div>
        ) : null}

        {/* ── Body ─────────────────────────────────────────────────────────── */}
        <div className="flex-1 overflow-y-auto p-5">
          {done ? (
            <div className="space-y-3 rounded-lg border border-success/40 bg-success/5 p-6 text-center">
              <Icons.check className="mx-auto size-10 text-success" />
              <div className="font-medium text-cream">
                Прегледа ги всички! Остават 0.
              </div>
              <div className="text-xs text-cream-muted">
                {liveEnabled
                  ? "Одобрените описания са качени в drinkbring.com."
                  : "Одобренията са записани в дневника като тренировка — магазинът не е променян."}
              </div>
            </div>
          ) : phase === "loading" ? (
            <div className="grid h-40 place-items-center text-cream-faint">
              <div className="flex items-center gap-2 text-sm">
                <Icons.loader className="size-4 animate-spin" />
                Зарежда се актуалното състояние от drinkbring.com…
              </div>
            </div>
          ) : phase === "error" ? (
            <div className="rounded-lg border border-danger/40 bg-danger/5 p-4 text-sm">
              <div className="mb-1 font-medium text-danger">Грешка</div>
              <div className="text-xs text-cream-muted">{error}</div>
              {hasNext ? (
                <div className="mt-2 text-xs text-cream-faint">
                  Можеш да продължиш със следващия продукт от стрелките отстрани.
                </div>
              ) : null}
            </div>
          ) : preview ? (
            <div className="space-y-4">
              {preview.shop_description_live_error ? (
                <div className="rounded-lg border border-warning/30 bg-warning/5 p-3 text-xs leading-relaxed text-cream-muted">
                  Не успяхме да заредим текущото състояние от магазина. Новата
                  версия по-долу е готова за преглед независимо от това.
                </div>
              ) : null}

              {/* Заглавие — the product title, led with its category word. */}
              <label className="block space-y-1.5">
                <span className="block text-[10.5px] font-semibold uppercase tracking-[0.13em] text-cream-faint">
                  Заглавие
                </span>
                <input
                  type="text"
                  value={editedTitle}
                  onChange={(e) => setEditedTitle(e.target.value)}
                  disabled={refining}
                  maxLength={200}
                  aria-label="Редактирай заглавието"
                  className="w-full rounded-lg border border-line-strong bg-surface px-3.5 py-2.5 text-[14px] text-cream focus:border-brass focus:outline-none focus:ring-4 focus:ring-brass/10 disabled:opacity-60"
                />
                <NowLine value={preview.shop_name_live} compareTo={editedTitle} />
              </label>

              {/* Подзаглавие — storefront line under the title. Empty = untouched. */}
              <label className="block space-y-1.5">
                <span className="block text-[10.5px] font-semibold uppercase tracking-[0.13em] text-cream-faint">
                  Подзаглавие
                </span>
                <input
                  type="text"
                  value={editedSubheading}
                  onChange={(e) => setEditedSubheading(e.target.value)}
                  disabled={refining}
                  maxLength={120}
                  placeholder="напр. Водка Тунайт Блъд Ориндж 1 л 40% · празно = без промяна"
                  aria-label="Редактирай подзаглавието"
                  className="w-full rounded-lg border border-line-strong bg-surface px-3.5 py-2.5 text-[14px] text-cream focus:border-brass focus:outline-none focus:ring-4 focus:ring-brass/10 disabled:opacity-60"
                />
                <NowLine
                  value={htmlToText(preview.shop_subheading_live)}
                  compareTo={editedSubheading}
                />
              </label>

              {/* Описание — the AI body, editable. */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.13em] text-cream-faint">
                    Описание
                  </span>
                  <Badge tone="brass">
                    <Icons.sparkles className="size-3" aria-hidden />
                    AI
                  </Badge>
                </div>
                <textarea
                  value={editedText}
                  onChange={(e) => setEditedText(e.target.value)}
                  disabled={refining}
                  aria-label="Редактирай новото описание"
                  className="h-64 w-full resize-y rounded-lg border border-line-strong bg-surface p-3.5 text-[13px] leading-relaxed text-cream focus:border-brass focus:outline-none focus:ring-4 focus:ring-brass/10 disabled:opacity-60"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] text-cream-faint mono-num">
                    {editedText.length} симв.
                  </span>
                  {preRefine != null && !refining ? (
                    <button
                      type="button"
                      onClick={() => {
                        setEditedText(preRefine);
                        setPreRefine(null);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-cream-faint transition-colors hover:text-brass cursor-pointer"
                    >
                      <Icons.refresh className="size-3" aria-hidden />
                      Върни преди подобряването
                    </button>
                  ) : null}
                </div>

                {/* Current shop description — quiet collapsible reference. */}
                {!htmlIsEmpty(preview.shop_description_live) ? (
                  <details className="group rounded-lg border border-line bg-ink">
                    <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[11.5px] text-cream-muted [&::-webkit-details-marker]:hidden">
                      <Icons.newspaper className="size-3.5 text-cream-faint" aria-hidden />
                      Текущо описание в магазина
                      <Icons.chevronRight className="ml-auto size-3.5 text-cream-faint transition-transform group-open:rotate-90" />
                    </summary>
                    <div
                      className="border-t border-line px-3 py-2.5 text-[12px] leading-relaxed text-cream-muted [&_p]:mb-2 [&_strong]:text-cream"
                      dangerouslySetInnerHTML={{
                        __html: preview.shop_description_live ?? "",
                      }}
                    />
                  </details>
                ) : (
                  <p className="text-[11px] leading-relaxed text-cream-faint">
                    Продуктът още няма описание в магазина — това ще е първото.
                  </p>
                )}
              </div>

              {/* ── Подобри с AI: quick chips + free-text hint ───────────── */}
              <div className="space-y-2.5 rounded-lg border border-line bg-ink p-3">
                <div className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-cream-faint">
                  <Icons.wand className="size-3.5 text-brass" aria-hidden />
                  Подобри с AI
                </div>
                <div className="flex flex-wrap gap-2">
                  {QUICK_HINTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => refine(q)}
                      disabled={!canAct}
                      className="rounded-full border border-line-strong bg-surface px-3 py-2 text-xs text-cream-muted transition-colors hover:border-brass hover:text-brass-strong disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer sm:py-1"
                    >
                      {q}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={hint}
                    onChange={(e) => setHint(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        refine();
                      }
                    }}
                    disabled={refining}
                    placeholder="Или напиши какво да промени AI…"
                    aria-label="Какво да промени AI (по избор)"
                    className="h-9 min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-3 text-xs text-cream placeholder:text-cream-faint focus:border-brass focus:outline-none disabled:opacity-60"
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    className="shrink-0"
                    onClick={() => refine()}
                    disabled={!canAct}
                  >
                    {refining ? (
                      <Icons.loader className="animate-spin" />
                    ) : (
                      <Icons.wand />
                    )}
                    {refining ? "Подобрявам…" : "Подобри"}
                  </Button>
                </div>
                {refineError ? (
                  <p className="text-[11px] text-danger">⚠ {refineError}</p>
                ) : (
                  <p className="text-[10px] leading-snug text-cream-faint">
                    Натисни чип за бърза промяна, или опиши своя. Всяко
                    подобряване се записва в дневника.
                  </p>
                )}
              </div>
            </div>
          ) : null}

          {!done && commitResult ? (
            <div
              className={cn(
                "mt-4 rounded-lg border p-3 text-xs",
                commitResult.ok
                  ? "border-success/30 bg-success/5 text-cream-muted"
                  : "border-danger/30 bg-danger/5 text-cream-muted",
              )}
            >
              {commitResult.dry_run ? (
                <>
                  <Icons.shield className="mr-1.5 inline size-3.5 text-brass" />
                  Тест: нищо не е изпратено към магазина. Записано в дневника
                  (№{commitResult.log_id}).
                </>
              ) : commitResult.ok ? (
                <>
                  <Icons.check className="mr-1.5 inline size-3.5 text-success" />
                  Качено успешно в магазина.
                </>
              ) : (
                <>
                  <Icons.x className="mr-1.5 inline size-3.5 text-danger" />
                  {commitResult.message ?? commitResult.error}
                </>
              )}
            </div>
          ) : null}
        </div>

        {/* ── Footer ───────────────────────────────────────────────────────── */}
        {done ? (
          <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3 sm:px-5">
            <Button variant="secondary" size="sm" onClick={onClose}>
              Затвори
            </Button>
          </footer>
        ) : phase === "ready" ? (
          <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3 sm:px-5">
            <span className="mr-auto hidden items-center gap-1.5 text-[11px] text-cream-faint sm:inline-flex">
              <kbd className="rounded border border-line-strong border-b-2 bg-ink px-1.5 font-mono text-[10px] text-cream-muted">
                ←
              </kbd>
              <kbd className="rounded border border-line-strong border-b-2 bg-ink px-1.5 font-mono text-[10px] text-cream-muted">
                →
              </kbd>
              за навигация между продуктите
            </span>
            <Button variant="ghost" size="sm" onClick={onClose}>
              Откажи
            </Button>
            <Button
              size="sm"
              onClick={() => callCommit(false)}
              disabled={busy || refining || editedText.trim().length === 0}
            >
              {busy ? <Icons.loader className="animate-spin" /> : <Icons.send />}
              {hasNext
                ? "Одобри и следващ"
                : liveEnabled
                  ? "Одобри и качи"
                  : "Одобри (тренировка)"}
            </Button>
          </footer>
        ) : null}
      </div>

      {/* Right navigation arrow — sits outside the modal panel */}
      <button
        className={cn(
          "size-9 flex-none rounded-full border border-line-strong/70 bg-ink-2/90 backdrop-blur-sm sm:size-12",
          "hidden items-center justify-center text-cream-faint transition-all cursor-pointer sm:flex",
          navNextDisabled
            ? "cursor-not-allowed opacity-20"
            : "hover:border-line-strong hover:text-cream",
        )}
        onClick={(e) => {
          e.stopPropagation();
          if (!navNextDisabled) onNavigate(index + 1);
        }}
        aria-label="Следващ продукт"
        aria-disabled={navNextDisabled}
      >
        <Icons.chevronRight className="size-5 sm:size-7" />
      </button>
    </div>
  );
}
