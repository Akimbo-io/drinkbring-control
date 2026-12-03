"use client";

/** „Запази за Фрина“: saves the prepared list so someone else can finish it. */
import * as React from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Icons } from "@/components/ui/icons";
import type { ReviewState } from "@/lib/sheet-review-store";
import { ReviewDialog, FIELD_BASE } from "@/components/catalog/review/parts";

/**
 * „Запази за Фрина" — writes the whole prepared review to the server as a batch.
 * Nothing is pushed to CloudCart; this is the hand-off so Frina can open the same
 * screen later and approve. The working sessionStorage copy is left intact, so
 * the operator can keep editing or push some rows directly afterwards.
 */
export function SaveForFrinaDialog({
  state,
  onClose,
}: {
  state: ReviewState;
  onClose: () => void;
}) {
  const router = useRouter();
  const [title, setTitle] = React.useState(state.fileName || "Партида за одобрение");
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [savedId, setSavedId] = React.useState<string | null>(null);

  const total = state.rows.length;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/catalog/review-batches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: title.trim(), note: note.trim() || null, state }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !data.id) throw new Error(data.error || `HTTP ${res.status}`);
      setSavedId(data.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ReviewDialog
      open
      onClose={onClose}
      label="Запази за Фрина"
      className="w-[min(30rem,94vw)]"
    >
      <div className="space-y-4 p-5">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-brass/10 text-brass">
            <Icons.inbox className="size-4" />
          </span>
          <div className="min-w-0">
            <h2 className="display text-[15px] font-semibold text-cream">Запази за Фрина</h2>
            <p className="mt-0.5 text-[12px] text-cream-faint">
              {total} {total === 1 ? "продукт" : "продукта"} — Фрина ги отваря от „За одобрение“ и
              ги качва, когато е готова. Нищо не се качва в магазина сега.
            </p>
          </div>
        </div>

        {savedId ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2 rounded-lg border border-success/40 bg-success/10 px-3 py-2.5 text-[13px] text-success">
              <Icons.check className="size-4 shrink-0" />
              Запазено. Фрина вече може да го отвори.
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={onClose}>
                Продължи тук
              </Button>
              <Button variant="primary" size="sm" onClick={() => router.push("/catalog/queue")}>
                <Icons.inbox /> Виж списъка
              </Button>
            </div>
          </div>
        ) : (
          <>
            <label className="block space-y-1.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-cream-faint">
                Заглавие
              </span>
              <input
                value={title}
                disabled={busy}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Партида за одобрение"
                className={cn(FIELD_BASE, "text-base sm:text-[13px]")}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-cream-faint">
                Бележка към Фрина <span className="text-cream-faint/70">(по избор)</span>
              </span>
              <Textarea
                value={note}
                disabled={busy}
                onChange={(e) => setNote(e.target.value)}
                rows={2}
                placeholder="напр. вината са проверени, качи ги"
                className="text-base sm:text-[13px]"
              />
            </label>

            {error ? (
              <p className="flex items-start gap-1.5 text-[12px] text-danger">
                <Icons.alert className="mt-px size-3.5 shrink-0" /> {error}
              </p>
            ) : null}

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
                Отказ
              </Button>
              <Button variant="primary" size="sm" onClick={save} disabled={busy || !title.trim()}>
                {busy ? <Icons.loader className="size-3.5 animate-spin" /> : <Icons.inbox />}
                Запази
              </Button>
            </div>
          </>
        )}
      </div>
    </ReviewDialog>
  );
}
