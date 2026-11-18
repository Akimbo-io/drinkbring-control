"use client";

/**
 * Record a voice note in the browser (MediaRecorder), play it back, hand the
 * blob to the parent. Chrome/Firefox record audio/webm, Safari (incl. iPhone)
 * audio/mp4; both go through the existing signed-upload route.
 */
import * as React from "react";
import { Icons } from "@/components/ui/icons";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { cn } from "@/lib/cn";

export type VoiceNote = { blob: Blob; mime: string; seconds: number; url: string };

const MAX_SECONDS = 180;

function pickMime(): string {
  const c = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  if (typeof MediaRecorder === "undefined") return "";
  return c.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
}

/** Upload a recorded note and return its public URL. */
export async function uploadVoiceNote(note: VoiceNote): Promise<string> {
  const ext = note.mime.includes("mp4") ? "mp4" : "webm";
  const r1 = await fetch("/api/social/videos/upload-url", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ filename: `voice-note.${ext}` }),
  });
  const d1 = (await r1.json()) as { path?: string; token?: string; publicUrl?: string; error?: string };
  if (!r1.ok || !d1.path || !d1.token || !d1.publicUrl) throw new Error(d1.error ?? "гласовата бележка не се качи");
  const sb = getSupabaseBrowserClient();
  const { error } = await sb.storage.from("studio").uploadToSignedUrl(d1.path, d1.token, note.blob, { contentType: note.mime.split(";")[0] });
  if (error) throw new Error(error.message);
  return d1.publicUrl;
}

export function VoiceRecorder({ value, onChange, disabled }: { value: VoiceNote | null; onChange: (v: VoiceNote | null) => void; disabled?: boolean }) {
  const [recording, setRecording] = React.useState(false);
  const [seconds, setSeconds] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const recRef = React.useRef<MediaRecorder | null>(null);
  const chunksRef = React.useRef<Blob[]>([]);
  const timerRef = React.useRef<number | null>(null);
  const startedRef = React.useRef(0);
  const supported = typeof window !== "undefined" && typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

  React.useEffect(() => () => { if (timerRef.current) window.clearInterval(timerRef.current); recRef.current?.stream.getTracks().forEach((t) => t.stop()); }, []);

  async function start() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = pickMime();
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      chunksRef.current = [];
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      rec.onstop = () => {
        const type = rec.mimeType || mime || "audio/webm";
        const blob = new Blob(chunksRef.current, { type });
        const secs = Math.max(1, Math.round((Date.now() - startedRef.current) / 1000));
        stream.getTracks().forEach((t) => t.stop());
        if (blob.size < 1000) { setError("Записът е празен. Опитай пак."); return; }
        onChange({ blob, mime: type, seconds: secs, url: URL.createObjectURL(blob) });
      };
      recRef.current = rec;
      startedRef.current = Date.now();
      rec.start(250);
      setRecording(true);
      setSeconds(0);
      timerRef.current = window.setInterval(() => {
        const s = Math.round((Date.now() - startedRef.current) / 1000);
        setSeconds(s);
        if (s >= MAX_SECONDS) stop();
      }, 500);
    } catch {
      setError("Няма достъп до микрофона. Разреши го в браузъра и опитай пак.");
    }
  }

  function stop() {
    if (timerRef.current) { window.clearInterval(timerRef.current); timerRef.current = null; }
    const rec = recRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
    setRecording(false);
  }

  if (!supported) return <p className="text-[11.5px] text-cream-faint">Гласовите бележки не се поддържат от този браузър.</p>;

  return (
    <div className="flex flex-col gap-2">
      {value ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2">
          <Icons.play className="size-4 text-gold" />
          <audio controls src={value.url} className="h-8 max-w-[240px]" />
          <span className="text-[11.5px] text-cream-faint">{value.seconds} сек</span>
          <button type="button" onClick={() => onChange(null)} disabled={disabled} className="ml-auto text-[11.5px] text-cream-muted hover:text-danger">Изтрий</button>
        </div>
      ) : (
        <button
          type="button"
          onClick={recording ? stop : start}
          disabled={disabled}
          className={cn(
            "inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-[12.5px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
            recording ? "border-danger/60 bg-danger/10 text-danger" : "border-line bg-surface text-cream-muted hover:border-brass/50 hover:text-cream",
          )}
        >
          {recording ? (
            <><span className="inline-block size-2.5 animate-pulse rounded-full bg-danger" /> Спри ({seconds} сек)</>
          ) : (
            <><Icons.music className="size-4" /> Запиши гласово</>
          )}
        </button>
      )}
      {error ? <p className="text-[11.5px] text-danger">{error}</p> : null}
    </div>
  );
}
