"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { ModeBanner } from "@/components/ui/mode-badge";
import { useDialogA11y } from "@/components/ui/use-dialog-a11y";
import { useJob } from "@/hooks/use-job";

type PreviewResponse = {
  cloudcart_id: number;
  name: string;
  url: string;
  ai_description: string;
  ai_enriched_at: string | null;
  cloudcart_pushed_at: string | null;
  shop_description_live: string | null;
  shop_description_live_error: string | null;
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

/** True when a (possibly HTML) description has no visible text — so an empty
 *  string, whitespace, or "<p></p>" all count as "no current description". */
function htmlIsEmpty(html: string | null): boolean {
  if (!html) return true;
  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;/gi, " ").trim().length === 0;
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
  const refine = async () => {
    if (refining || busy) return;
    const base = editedText;
    if (base.trim().length === 0) return;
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
          hint: hint.trim() || undefined,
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/80 backdrop-blur-sm p-2 sm:p-4 gap-1 sm:gap-3"
      onClick={onClose}
    >
      {/* Left navigation arrow — sits outside the modal panel */}
      <button
        className={cn(
          "flex-none size-9 sm:size-12 rounded-full border border-line-strong/60 bg-ink-3/80 backdrop-blur-sm",
          "flex items-center justify-center text-cream-faint transition-all cursor-pointer",
          navPrevDisabled
            ? "opacity-20 cursor-not-allowed"
            : "hover:text-cream hover:border-line-strong hover:bg-ink-3",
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
        className="relative w-full max-w-5xl max-h-[90vh] flex flex-col rounded-xl border border-line-strong bg-ink-2 shadow-2xl overflow-hidden outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header: product thumbnail + name + price + counter + close */}
        <header className="flex items-center justify-between gap-4 border-b border-line px-5 py-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            {/* Product thumbnail — appears once preview loads */}
            <div className="size-11 rounded-lg overflow-hidden border border-line bg-ink-3 shrink-0 flex items-center justify-center">
              {preview?.image_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={preview.image_url}
                  alt=""
                  className="size-11 object-cover"
                />
              ) : (
                <Icons.sparkles className="size-4 text-brass" />
              )}
            </div>
            <div className="min-w-0">
              <div
                id={TITLE_ID}
                className="text-sm font-medium text-cream truncate leading-snug"
              >
                {done ? "Прегледът завърши" : current.name}
              </div>
              <div className="flex items-center gap-2 text-[11px] text-cream-faint mono-num mt-0.5">
                {done ? (
                  <span>Опашката е обработена</span>
                ) : (
                  <>
                    <span>CloudCart #{cloudcartId}</span>
                    {preview?.price != null && (
                      <>
                        <span className="opacity-40">·</span>
                        <span className="text-brass whitespace-nowrap">
                          {preview.price.toFixed(2)} EUR
                        </span>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span
              className="text-[11px] text-cream-faint tabular-nums"
              aria-live="polite"
            >
              {index + 1} от {queue.length}
            </span>
            <button
              onClick={onClose}
              aria-label="Затвори"
              className="text-cream-faint hover:text-cream transition-colors cursor-pointer"
            >
              <Icons.x className="size-5" />
            </button>
          </div>
        </header>

        <div className="px-5 pt-4 shrink-0">
          <ModeBanner live={liveEnabled} />
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {done ? (
            <div className="rounded-md border border-success/40 bg-success/5 p-6 text-center space-y-3">
              <Icons.check className="mx-auto size-10 text-success" />
              <div className="text-cream font-medium">
                Прегледа ги всички! Остават 0.
              </div>
              <div className="text-cream-muted text-xs">
                {liveEnabled
                  ? "Одобрените описания са качени в drinkbring.com."
                  : "Одобренията са записани в дневника като тренировка — магазинът не е променян."}
              </div>
            </div>
          ) : phase === "loading" ? (
            <div className="grid place-items-center h-40 text-cream-faint">
              <div className="flex items-center gap-2 text-sm">
                <Icons.loader className="animate-spin size-4" />
                Зарежда се актуалното състояние от drinkbring.com…
              </div>
            </div>
          ) : phase === "error" ? (
            <div className="rounded-md border border-danger/40 bg-danger/5 p-4 text-sm">
              <div className="text-danger font-medium mb-1">Грешка</div>
              <div className="text-cream-muted text-xs">{error}</div>
              {hasNext ? (
                <div className="text-cream-faint text-xs mt-2">
                  Можеш да продължиш със следващия продукт от стрелките отстрани.
                </div>
              ) : null}
            </div>
          ) : preview ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Pane
                label="В момента в drinkbring.com"
                badge={<Badge tone="neutral">текущо</Badge>}
              >
                {preview.shop_description_live_error ? (
                  <div className="rounded-md border border-warning/30 bg-warning/5 p-3 text-xs text-cream-muted leading-relaxed">
                    Не успяхме да заредим текущото описание от магазина. Новата
                    версия вдясно е готова за преглед независимо от това.
                  </div>
                ) : htmlIsEmpty(preview.shop_description_live) ? (
                  <div className="text-xs text-cream-faint italic leading-relaxed">
                    Този продукт още няма описание в магазина — това ще е първото.
                  </div>
                ) : (
                  <div
                    className="prose prose-sm prose-invert max-w-none text-cream-muted text-xs leading-relaxed"
                    dangerouslySetInnerHTML={{
                      __html: preview.shop_description_live ?? "",
                    }}
                  />
                )}
              </Pane>
              <Pane
                label="Новата версия (можеш да я редактираш)"
                badge={<Badge tone="brass">AI</Badge>}
              >
                <textarea
                  value={editedText}
                  onChange={(e) => setEditedText(e.target.value)}
                  disabled={refining}
                  aria-label="Редактирай новото описание"
                  className="w-full h-72 rounded-md border border-line bg-ink-2 p-3 text-xs text-cream leading-relaxed focus:border-brass focus:outline-none resize-vertical disabled:opacity-60"
                />
                <div className="mt-1.5 space-y-2">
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
                      placeholder="Какво да промени AI? напр. „по-кратко“, „наблегни на подаръка“ (по избор)"
                      aria-label="Какво да промени AI (по избор)"
                      className="h-8 min-w-0 flex-1 rounded-md border border-line bg-ink-2 px-2.5 text-xs text-cream placeholder:text-cream-faint focus:border-brass focus:outline-none disabled:opacity-60"
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      className="shrink-0"
                      onClick={refine}
                      disabled={refining || busy || editedText.trim().length === 0}
                    >
                      {refining ? (
                        <Icons.loader className="animate-spin" />
                      ) : (
                        <Icons.wand />
                      )}
                      {refining ? "Подобрявам…" : "Подобри с AI"}
                    </Button>
                  </div>
                  {refineError ? (
                    <p className="text-[11px] text-danger">⚠ {refineError}</p>
                  ) : (
                    <p className="text-[10px] leading-snug text-cream-faint">
                      Напиши какво да се промени и натисни „Подобри с AI“. Празно
                      поле = общо подобрение. Всяко подобряване се записва в дневника.
                    </p>
                  )}
                </div>
              </Pane>
            </div>
          ) : null}

          {!done && commitResult ? (
            <div
              className={cn(
                "mt-4 rounded-md border p-3 text-xs",
                commitResult.ok
                  ? "border-success/30 bg-success/5 text-cream-muted"
                  : "border-danger/30 bg-danger/5 text-cream-muted",
              )}
            >
              {commitResult.dry_run ? (
                <>
                  <Icons.shield className="inline size-3.5 mr-1.5 text-brass" />
                  Тест: нищо не е изпратено към магазина. Записано в дневника
                  (№{commitResult.log_id}).
                </>
              ) : commitResult.ok ? (
                <>
                  <Icons.check className="inline size-3.5 mr-1.5 text-success" />
                  Качено успешно в магазина.
                </>
              ) : (
                <>
                  <Icons.x className="inline size-3.5 mr-1.5 text-danger" />
                  {commitResult.message ?? commitResult.error}
                </>
              )}
            </div>
          ) : null}
        </div>

        {done ? (
          <footer className="border-t border-line px-5 py-3 flex flex-wrap items-center justify-end gap-2 shrink-0">
            <Button variant="secondary" size="sm" onClick={onClose}>
              Затвори
            </Button>
          </footer>
        ) : phase === "ready" ? (
          <footer className="border-t border-line px-5 py-3 flex flex-wrap items-center justify-end gap-2 shrink-0">
            <Button variant="ghost" size="sm" onClick={onClose}>
              Откажи
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => callCommit(true)}
              disabled={busy || refining || editedText.trim().length === 0}
            >
              {busy ? <Icons.loader className="animate-spin" /> : <Icons.shield />}
              Симулирай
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
          "flex-none size-9 sm:size-12 rounded-full border border-line-strong/60 bg-ink-3/80 backdrop-blur-sm",
          "flex items-center justify-center text-cream-faint transition-all cursor-pointer",
          navNextDisabled
            ? "opacity-20 cursor-not-allowed"
            : "hover:text-cream hover:border-line-strong hover:bg-ink-3",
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

function Pane({
  label,
  badge,
  children,
}: {
  label: string;
  badge: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] uppercase tracking-wider text-cream-faint">
          {label}
        </span>
        {badge}
      </div>
      <div className="rounded-md border border-line bg-surface/40 p-3 max-h-80 overflow-y-auto">
        {children}
      </div>
    </div>
  );
}
