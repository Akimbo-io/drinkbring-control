"use client";

/**
 * „Нова статия“ — one-click draft from the 12-week seed calendar.
 *
 * Hits /api/blog/quickdraft, which runs the same picker as the daily cron
 * (first uncovered keyword, else stalest topic) with force: true so the
 * operator always gets a fresh draft on demand. Generation takes 1–3 minutes;
 * the button stays disabled the whole time and refreshes the page on done.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";

function humanizeError(raw: string | null | undefined, fallback: string): string {
  const msg = (raw ?? "").trim();
  if (/[А-Яа-я]/.test(msg)) return msg;
  if (msg.includes("SUPABASE_SERVICE_ROLE_KEY")) {
    return "Системата още не е настроена докрай. Свържи се с Anchor Media.";
  }
  return fallback;
}

export function NewArticleButton() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);

  const generate = async () => {
    if (busy) return;
    setBusy(true);
    const toastId = toast.loading("Клод пише нова статия…", {
      description: "Обикновено отнема 1–3 минути. Можеш да продължиш работата си.",
    });
    try {
      const res = await fetch("/api/blog/quickdraft", { method: "POST" });
      const data = (await res.json()) as {
        ok?: boolean;
        title?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? "Генерирането не мина. Опитай пак след малко.");
      }
      toast.success("Готова чернова", {
        id: toastId,
        description: data.title ?? "Прегледай я в списъка със статии.",
      });
      router.refresh();
    } catch (e) {
      toast.error("Не успях", {
        id: toastId,
        description: humanizeError(
          (e as Error).message,
          "Генерирането не мина. Опитай пак след малко.",
        ),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button size="sm" onClick={generate} disabled={busy}>
      {busy ? <Icons.loader className="animate-spin" /> : <Icons.pen />}
      {busy ? "Пиша…" : "Нова статия"}
    </Button>
  );
}
