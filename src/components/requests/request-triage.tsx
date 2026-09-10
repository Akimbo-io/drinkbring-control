"use client";

/**
 * The request's thread and, for the Anchor team, the decision controls.
 * Members see the status and can reply; only Anchor moves the status.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/input";
import { Icons } from "@/components/ui/icons";
import { canTransition, STATUS_LABEL, STATUS_TONE, type ChangeRequest, type RequestComment, type RequestStatus } from "@/lib/change-requests-shared";
import { VoiceRecorder, uploadVoiceNote, type VoiceNote } from "@/components/requests/voice-recorder";

const ACTIONS: Array<{ to: RequestStatus; label: string; variant: "primary" | "secondary" }> = [
  { to: "accepted", label: "Приеми", variant: "primary" },
  { to: "in_progress", label: "В работа", variant: "secondary" },
  { to: "done", label: "Готово", variant: "primary" },
  { to: "rejected", label: "Откажи", variant: "secondary" },
];

export function RequestTriage({ request, comments, isAnchor }: { request: ChangeRequest; comments: RequestComment[]; isAnchor: boolean }) {
  const router = useRouter();
  const [note, setNote] = React.useState(request.decision_note ?? "");
  const [reply, setReply] = React.useState("");
  const [voice, setVoice] = React.useState<VoiceNote | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  async function decide(to: RequestStatus) {
    if (busy) return;
    if (to === "rejected" && !window.confirm("Ще откажем заявката. Човекът ще види бележката ти. Продължи?")) return;
    setBusy(to); setError(null);
    const res = await fetch(`/api/requests/${request.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: to, decision_note: note.trim() || null }),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) setError(json.error ?? "Не се получи.");
    else router.refresh();
    setBusy(null);
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (busy || (reply.trim().length < 2 && !voice)) return;
    setBusy("reply"); setError(null);
    try {
      const voice_url = voice ? await uploadVoiceNote(voice) : null;
      const res = await fetch(`/api/requests/${request.id}/comments`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: reply, voice_url }),
      });
      if (!res.ok) setError("Отговорът не се изпрати.");
      else { setReply(""); setVoice(null); router.refresh(); }
    } catch (err) {
      setError((err as Error).message || "Отговорът не се изпрати.");
    }
    setBusy(null);
  }

  return (
    <div className="flex flex-col gap-5">
      {isAnchor ? (
        <div className="rounded-xl border border-brass/40 bg-brass/5 p-4">
          <div className="mb-2 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wide text-brass"><Icons.shield className="size-3.5" /> Решение на Anchor</div>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={2000} placeholder="Какво решаваме и кога. Човекът ще види това под заявката си." />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {ACTIONS.filter((a) => canTransition(request.status, a.to)).map((a) => (
              <Button key={a.to} size="sm" variant={a.variant} onClick={() => decide(a.to)} disabled={busy != null}>
                {busy === a.to ? <Icons.loader className="animate-spin" /> : null} {a.label}
              </Button>
            ))}
            <Badge tone={STATUS_TONE[request.status]}>{STATUS_LABEL[request.status]}</Badge>
          </div>
        </div>
      ) : request.decision_note ? (
        <div className="rounded-xl border border-line bg-surface p-4">
          <div className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-cream-faint">Отговор от Anchor</div>
          <p className="whitespace-pre-line text-[13.5px] text-cream">{request.decision_note}</p>
        </div>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-[14px] font-semibold">Разговор</h2>
        {comments.length === 0 ? <p className="text-[12.5px] text-cream-faint">Още няма отговори.</p> : null}
        {comments.map((c) => (
          <div key={c.id} className={c.is_anchor ? "rounded-xl border border-brass/30 bg-brass/5 p-3" : "rounded-xl border border-line bg-surface p-3"}>
            <div className="mb-1 flex items-center justify-between gap-2 text-[11.5px] text-cream-faint">
              <span className="font-semibold text-cream">{c.author_name ?? c.author_email ?? "член на екипа"}{c.is_anchor ? " · Anchor" : ""}</span>
              <span>{new Date(c.created_at).toLocaleString("bg-BG", { timeZone: "Europe/Sofia", dateStyle: "medium", timeStyle: "short" })}</span>
            </div>
            {c.body && c.body !== "(гласова бележка)" ? <p className="whitespace-pre-line text-[13.5px]">{c.body}</p> : null}
            {c.voice_url ? <VoicePlayback url={c.voice_url} transcript={c.voice_transcript} /> : null}
          </div>
        ))}
        <form onSubmit={send} className="flex flex-col gap-2">
          <Textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={3} maxLength={4000} placeholder="Отговор или уточнение, с текст или гласово" />
          <VoiceRecorder value={voice} onChange={setVoice} disabled={busy != null} />
          <div className="flex items-center justify-end gap-2">
            {error ? <span className="text-[12px] text-danger">{error}</span> : null}
            <Button type="submit" size="sm" variant="secondary" disabled={busy != null || (reply.trim().length < 2 && !voice)}>
              {busy === "reply" ? <Icons.loader className="animate-spin" /> : <Icons.send />} Изпрати
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}

/** A stored voice note with its transcript, on a request or a reply. */
export function VoicePlayback({ url, transcript }: { url: string; transcript: string | null }) {
  return (
    <div className="mt-2 flex flex-col gap-1.5 rounded-lg border border-line bg-ink-2/60 px-3 py-2">
      <div className="flex items-center gap-2">
        <Icons.play className="size-4 text-gold" />
        <audio controls src={url} preload="none" className="h-8 w-full max-w-[320px]" />
      </div>
      {transcript ? <p className="text-[12.5px] text-cream-muted"><span className="font-semibold text-cream">Текст:</span> {transcript}</p> : null}
    </div>
  );
}
