"use client";

/**
 * "Заяви промяна": a floating button on every dashboard screen. Opens a short
 * form (bug / change / idea, title, description, optional screenshot); the
 * current page is captured automatically. Files a change request that Anchor
 * reviews before anything is built. Nothing on the live shop changes here.
 */
import * as React from "react";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDialogA11y } from "@/components/ui/use-dialog-a11y";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { cn } from "@/lib/cn";
import { VoiceRecorder, uploadVoiceNote, type VoiceNote } from "@/components/requests/voice-recorder";

const KINDS = [
  { value: "bug", label: "Грешка", hint: "Нещо не работи или показва грешно" },
  { value: "change", label: "Промяна", hint: "Работи, но искам да е различно" },
  { value: "idea", label: "Идея", hint: "Ново нещо, което би помогнало" },
] as const;

type Kind = (typeof KINDS)[number]["value"];

export function RequestButton() {
  const [open, setOpen] = React.useState(false);
  const [doneId, setDoneId] = React.useState<number | null>(null);
  return (
    <>
      <button
        type="button"
        onClick={() => { setDoneId(null); setOpen(true); }}
        className={cn(
          "fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full border border-line bg-ink-2 px-4 py-2.5 text-[12.5px] font-semibold text-cream shadow-lg",
          "hover:border-brass/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
        )}
        aria-haspopup="dialog"
      >
        <Icons.chat className="size-4 text-gold" />
        <span className="hidden sm:inline">Заяви промяна</span>
      </button>
      {open ? <RequestDialog onClose={() => setOpen(false)} onDone={(id) => { setDoneId(id); }} doneId={doneId} /> : null}
    </>
  );
}

function RequestDialog({ onClose, onDone, doneId }: { onClose: () => void; onDone: (id: number) => void; doneId: number | null }) {
  const pathname = usePathname();
  const [kind, setKind] = React.useState<Kind>("change");
  const [title, setTitle] = React.useState("");
  const [body, setBody] = React.useState("");
  const [high, setHigh] = React.useState(false);
  const [file, setFile] = React.useState<File | null>(null);
  const [voice, setVoice] = React.useState<VoiceNote | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const { panelRef, panelProps } = useDialogA11y({ onClose, titleId: "request-title", enabled: !busy });
  const pageTitle = typeof document !== "undefined" ? document.title : "";

  async function uploadScreenshot(f: File): Promise<string> {
    const r1 = await fetch("/api/social/videos/upload-url", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ filename: f.name }),
    });
    const d1 = (await r1.json()) as { path?: string; token?: string; publicUrl?: string; error?: string };
    if (!r1.ok || !d1.path || !d1.token || !d1.publicUrl) throw new Error(d1.error ?? "снимката не се качи");
    const sb = getSupabaseBrowserClient();
    const { error: upErr } = await sb.storage.from("studio").uploadToSignedUrl(d1.path, d1.token, f, { contentType: f.type || "image/png" });
    if (upErr) throw new Error(upErr.message);
    return d1.publicUrl;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const screenshot_url = file ? await uploadScreenshot(file) : null;
      const voice_url = voice ? await uploadVoiceNote(voice) : null;
      const res = await fetch("/api/requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, title, body, page_path: pathname, page_title: pageTitle, screenshot_url, voice_url, priority: high ? "high" : "normal" }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; request?: { id: number } };
      if (!res.ok || !json.ok || !json.request) { setError(json.error ?? "Не се получи. Опитай пак."); setBusy(false); return; }
      onDone(json.request.id);
    } catch (err) {
      setError((err as Error).message || "Не се получи. Опитай пак.");
    }
    setBusy(false);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" onClick={onClose}>
      <div
        ref={panelRef}
        {...panelProps}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl border border-line bg-ink-2 p-5 shadow-2xl"
      >
        {doneId ? (
          <div className="flex flex-col gap-3">
            <h2 id="request-title" className="text-[16px] font-semibold">Получихме заявката</h2>
            <p className="text-[13px] text-cream-muted">
              Ще я прегледаме и ще ти пишем какво решаваме, преди нещо да влезе в системата. Следиш я в „Заявки“ като № {doneId}.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={onClose}>Затвори</Button>
              <Button size="sm" asChild><a href={`/requests/${doneId}`}>Отвори заявката</a></Button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-4">
            <div>
              <h2 id="request-title" className="text-[16px] font-semibold">Заяви промяна</h2>
              <p className="text-[12px] text-cream-faint">Страница: <span className="font-mono">{pathname}</span>. Anchor преглежда всяка заявка преди да я направи.</p>
            </div>
            <div role="group" aria-label="Вид" className="grid grid-cols-3 gap-2">
              {KINDS.map((k) => (
                <button
                  key={k.value}
                  type="button"
                  aria-pressed={kind === k.value}
                  onClick={() => setKind(k.value)}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
                    kind === k.value ? "border-brass bg-brass/10" : "border-line bg-surface hover:border-brass/40",
                  )}
                >
                  <span className="block text-[13px] font-semibold">{k.label}</span>
                  <span className="block text-[11px] text-cream-faint">{k.hint}</span>
                </button>
              ))}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="req-title">Заглавие</Label>
              <Input id="req-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={140} placeholder="Напр. сянката под бутилката се отделя" required />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="req-body">Какво искаш да се промени</Label>
              <Textarea id="req-body" value={body} onChange={(e) => setBody(e.target.value)} rows={4} maxLength={4000} placeholder="Какво виждаш, какво очакваш, при кой продукт или екран. Или го кажи гласово по-долу." required={!voice} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Гласова бележка (по желание, до 3 минути)</Label>
              <VoiceRecorder value={voice} onChange={setVoice} disabled={busy} />
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-[12.5px] text-cream-muted">
                <input type="checkbox" checked={high} onChange={(e) => setHigh(e.target.checked)} className="accent-brass" /> Спешно е
              </label>
              <label className="flex items-center gap-2 text-[12.5px] text-cream-muted">
                <Icons.image className="size-4 text-cream-faint" />
                <span>{file ? file.name : "Снимка на екрана (по желание)"}</span>
                <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </label>
            </div>
            {error ? <p role="alert" className="text-[12px] text-danger">{error}</p> : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={onClose} disabled={busy}>Отказ</Button>
              <Button type="submit" size="sm" disabled={busy}>
                {busy ? <><Icons.loader className="animate-spin" /> Изпращам</> : <><Icons.send /> Изпрати заявката</>}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
