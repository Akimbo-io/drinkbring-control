"use client";

/**
 * "Отхвърли" confirmation dialog for a price suggestion. Persists the
 * (product, shop) pair via POST /api/competitors/dismiss so a bad match
 * stops resurfacing in the queue every day. Reversible: the pair lands in
 * "Скрити предложения" with a "Върни" undo — nothing disappears silently.
 *
 * Used standalone from the suggestions table and nested inside the approval
 * conveyor (price-modal.tsx suspends its own a11y layer while this is open).
 *
 * Defensive: while the db/030 migration isn't applied the API answers 503 —
 * shown here as a calm notice, never a crash.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { useDialogA11y } from "@/components/ui/use-dialog-a11y";

/**
 * The "wrong match" reason is special: it isn't just a hidden suggestion, it's
 * a real match rejection (db/034). Picking it scrubs the offer from the whole
 * comparison and tells the matcher never to re-link it. Every other reason is a
 * plain skip (the price stays visible, only the suggestion is muted).
 */
const WRONG_MATCH_REASON = "Грешно съвпадение";

/** Reason options agreed with the worker — stored as plain Bulgarian text. */
const REASONS = [
  WRONG_MATCH_REASON,
  "Друг обем",
  "Умишлено по-висока цена",
  "Друго",
] as const;

export type DismissTarget = {
  productId: number;
  shopId: string;
  productName: string;
  shopName: string;
};

export function DismissDialog({
  target,
  onClose,
  onDismissed,
}: {
  target: DismissTarget;
  onClose: () => void;
  /** Called only after the API confirmed the dismissal. */
  onDismissed: () => void;
}) {
  const [choice, setChoice] = React.useState<string>(REASONS[0]);
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // 503: db/030 not applied yet — calm notice instead of an error.
  const [pending, setPending] = React.useState(false);

  const titleId = "dismiss-dialog-title";
  const selectId = React.useId();
  const noteId = React.useId();
  const { panelRef, panelProps } = useDialogA11y({
    onClose: () => {
      if (!busy) onClose();
    },
    titleId,
  });

  const isWrongMatch = choice === WRONG_MATCH_REASON;

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setPending(false);
    try {
      const reason =
        choice === "Друго" ? note.trim() || "Друго" : choice;
      const res = await fetch("/api/competitors/dismiss", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          product_id: target.productId,
          shop_id: target.shopId,
          reason,
          kind: isWrongMatch ? "wrong_match" : "skip",
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 503) {
        setPending(true);
        return;
      }
      if (!res.ok) {
        throw new Error(data.error ?? "Скриването не успя. Опитай отново.");
      }
      onDismissed();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] grid place-items-center bg-ink/80 backdrop-blur-sm p-4"
      onClick={(e) => {
        e.stopPropagation();
        if (!busy) onClose();
      }}
    >
      <div
        ref={panelRef}
        {...panelProps}
        className="relative w-full max-w-md max-h-[90dvh] flex flex-col rounded-xl border border-line-strong bg-ink-2 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 h-14">
          <div className="flex items-center gap-3 min-w-0">
            <Icons.eyeOff className="size-4 text-brass shrink-0" aria-hidden />
            <div id={titleId} className="text-sm text-cream truncate">
              {isWrongMatch ? "Грешно съвпадение" : "Отхвърли предложението"}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!busy) onClose();
            }}
            disabled={busy}
            aria-label="Затвори"
            className="grid size-10 shrink-0 place-items-center sm:size-auto rounded p-1 text-cream-faint hover:text-cream transition-colors cursor-pointer disabled:opacity-40"
          >
            <Icons.x className="size-5" aria-hidden />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <p className="text-xs text-cream-muted leading-relaxed">
            {isWrongMatch ? (
              <>
                Офертата на{" "}
                <strong className="text-cream">{target.shopName}</strong> не е
                същият продукт като{" "}
                <strong className="text-cream">{target.productName}</strong>. Тя
                се премахва напълно от сравнението (цена, класиране, средни) и
                повече няма да се свързва автоматично с този продукт. Винаги
                можеш да я върнеш от „Скрити предложения“.
              </>
            ) : (
              <>
                Двойката{" "}
                <strong className="text-cream">{target.productName}</strong> ·{" "}
                <strong className="text-cream">{target.shopName}</strong> спира
                да подава предложения. Ако друг магазин предлага по-ниска цена,
                предложението се преизчислява от него. Винаги можеш да я върнеш
                от „Скрити предложения“.
              </>
            )}
          </p>

          <div>
            <label
              htmlFor={selectId}
              className="text-[11px] uppercase tracking-wider text-cream-faint block mb-2"
            >
              Причина
            </label>
            <select
              id={selectId}
              value={choice}
              onChange={(e) => setChoice(e.target.value)}
              disabled={busy}
              className="w-full rounded-md border border-line bg-surface/40 px-3 py-2 text-xs text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60 [color-scheme:dark]"
            >
              {REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          {choice === "Друго" ? (
            <div>
              <label
                htmlFor={noteId}
                className="text-[11px] uppercase tracking-wider text-cream-faint block mb-2"
              >
                Опиши накратко
              </label>
              <input
                id={noteId}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                disabled={busy}
                placeholder="Например: цената включва доставка"
                className="w-full rounded-md border border-line bg-surface/40 px-3 py-2 text-xs text-cream placeholder:text-cream-faint focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60"
              />
            </div>
          ) : null}

          {pending ? (
            <div
              role="alert"
              className="rounded-md border border-warning/30 bg-warning/5 p-3 text-xs text-cream-muted"
            >
              <Icons.info className="inline size-3.5 mr-1.5 text-warning" aria-hidden />
              Функцията очаква активиране от техническия екип.
            </div>
          ) : null}
          {error ? (
            <div
              role="alert"
              className="rounded-md border border-danger/30 bg-danger/5 p-3 text-xs text-cream-muted"
            >
              <Icons.x className="inline size-3.5 mr-1.5 text-danger" aria-hidden />
              {error}
            </div>
          ) : null}
        </div>

        <footer className="border-t border-line px-5 py-3 flex shrink-0 items-center justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
            Откажи
          </Button>
          <Button size="sm" onClick={confirm} disabled={busy || pending}>
            {busy ? <Icons.loader className="animate-spin" /> : <Icons.eyeOff />}
            {isWrongMatch ? "Маркирай" : "Отхвърли"}
          </Button>
        </footer>
      </div>
    </div>
  );
}
