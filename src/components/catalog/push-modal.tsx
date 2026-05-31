"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";

type PreviewResponse = {
  cloudcart_id: number;
  name: string;
  url: string;
  ai_description: string;
  ai_enriched_at: string | null;
  cloudcart_pushed_at: string | null;
  shop_description_live: string | null;
  shop_description_live_error: string | null;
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

type Phase = "loading" | "ready" | "committed" | "error";

export function PushModal({
  cloudcartId,
  name,
  liveEnabled,
  onClose,
}: {
  cloudcartId: number;
  name: string;
  liveEnabled: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [phase, setPhase] = React.useState<Phase>("loading");
  const [preview, setPreview] = React.useState<PreviewResponse | null>(null);
  const [editedText, setEditedText] = React.useState<string>("");
  const [commitResult, setCommitResult] = React.useState<CommitResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  // Load preview once
  React.useEffect(() => {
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

  // Close on Escape
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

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
      setCommitResult(data);
      if (data.ok && !data.dry_run) {
        setPhase("committed");
        // pending list will drop this product after refresh
        router.refresh();
      } else if (res.status === 409 || res.status === 428) {
        // Shop changed since the preview (or none loaded) — refresh the
        // "current" pane so the operator reviews the real state before retrying.
        await reloadPreview();
      }
    } catch (e) {
      setError((e as Error).message);
      setPhase("error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-5xl max-h-[90vh] flex flex-col rounded-xl border border-line-strong bg-ink-2 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-line px-5 h-14 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <Icons.sparkles className="size-4 text-brass shrink-0" />
            <div className="min-w-0">
              <div className="text-sm text-cream truncate">{name}</div>
              <div className="text-[11px] text-cream-faint mono-num">
                CloudCart #{cloudcartId}
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Затвори"
            className="text-cream-faint hover:text-cream transition-colors cursor-pointer"
          >
            <Icons.x className="size-5" />
          </button>
        </header>

        {!liveEnabled ? (
          <div className="border-b border-warning/30 bg-warning/5 px-5 py-2 text-xs text-cream-muted">
            <Icons.shield className="inline size-3.5 mr-1.5 text-warning" />
            Live PATCH е изключен (
            <code className="text-cream">CLOUDCART_PUSH_ENABLED=false</code>
            ). „Одобри и качи“ ще симулира — нищо няма да попадне в магазина.
          </div>
        ) : null}

        <div className="flex-1 overflow-y-auto p-5">
          {phase === "loading" ? (
            <div className="grid place-items-center h-40 text-cream-faint">
              <div className="flex items-center gap-2 text-sm">
                <Icons.loader className="animate-spin size-4" />
                Зарежда живо състояние от drinkbring.com…
              </div>
            </div>
          ) : phase === "error" ? (
            <div className="rounded-md border border-danger/40 bg-danger/5 p-4 text-sm">
              <div className="text-danger font-medium mb-1">Грешка</div>
              <div className="text-cream-muted text-xs">{error}</div>
            </div>
          ) : phase === "committed" ? (
            <div className="rounded-md border border-success/40 bg-success/5 p-5 text-center space-y-3">
              <Icons.check className="mx-auto size-10 text-success" />
              <div className="text-cream font-medium">Качено в магазина</div>
              <div className="text-cream-muted text-xs">
                drinkbring.com сега показва новото описание. Виж в{" "}
                <a
                  href={preview?.url ?? "#"}
                  target="_blank"
                  className="underline hover:text-brass"
                  rel="noreferrer"
                >
                  страницата на продукта
                </a>
                .
              </div>
            </div>
          ) : preview ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Pane
                label="В момента на drinkbring.com"
                badge={<Badge tone="neutral">текущо</Badge>}
              >
                <div
                  className="prose prose-sm prose-invert max-w-none text-cream-muted text-xs leading-relaxed"
                  dangerouslySetInnerHTML={{
                    __html:
                      preview.shop_description_live ??
                      "<em class='text-cream-faint'>празно</em>",
                  }}
                />
              </Pane>
              <Pane
                label="Новата версия (можеш да я редактираш)"
                badge={<Badge tone="brass">AI</Badge>}
              >
                <textarea
                  value={editedText}
                  onChange={(e) => setEditedText(e.target.value)}
                  className="w-full h-72 rounded-md border border-line bg-ink-2 p-3 text-xs text-cream leading-relaxed focus:border-brass focus:outline-none resize-vertical"
                />
                <div className="text-[10px] text-cream-faint mt-1 mono-num">
                  {editedText.length} симв.
                </div>
              </Pane>
            </div>
          ) : null}

          {commitResult ? (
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
                  Симулация —{" "}
                  {commitResult.reason === "push disabled by env"
                    ? "нищо не е изпратено (env=false)"
                    : "нищо не е изпратено"}
                  . Log #{commitResult.log_id}.
                </>
              ) : commitResult.ok ? (
                <>
                  <Icons.check className="inline size-3.5 mr-1.5 text-success" />
                  Качено успешно — HTTP {commitResult.http_status}. Log #
                  {commitResult.log_id}.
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

        {phase === "ready" || phase === "committed" ? (
          <footer className="border-t border-line px-5 py-3 flex items-center justify-end gap-2 shrink-0">
            <Button variant="ghost" size="sm" onClick={onClose}>
              {phase === "committed" ? "Затвори" : "Откажи"}
            </Button>
            {phase === "ready" ? (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => callCommit(true)}
                  disabled={busy || editedText.trim().length === 0}
                >
                  {busy ? <Icons.loader className="animate-spin" /> : <Icons.shield />}
                  Симулирай
                </Button>
                <Button
                  size="sm"
                  onClick={() => callCommit(false)}
                  disabled={busy || editedText.trim().length === 0}
                >
                  {busy ? <Icons.loader className="animate-spin" /> : <Icons.send />}
                  {liveEnabled ? "Одобри и качи" : "Одобри (симулация)"}
                </Button>
              </>
            ) : null}
          </footer>
        ) : null}
      </div>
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
