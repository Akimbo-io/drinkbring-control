"use client";

/**
 * „Нова статия" — one click, full auto.
 *
 * The button runs the whole pipeline by itself: the server picks the next topic
 * from the 12-week plan, Claude writes the draft from the live catalog, then the
 * cover + in-article hero images are generated. The post lands as a DRAFT —
 * nothing reaches CloudCart until the operator goes through the publish gate on
 * the article card.
 *
 * Two requests, chained: each AI step can run for minutes, so we keep them as
 * separate calls (article → image) rather than one server call that would blow
 * past the function time limit. Progress rides a non-blocking sonner toast, so
 * the operator can keep working while it runs.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { runBlogImages, BlogImageError } from "@/lib/blog-image-client";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";

/**
 * Bulgarian-only errors: already-Bulgarian server messages pass through, known
 * config errors get a friendly explanation, raw English dev strings and network
 * failures fall back to `fallback`.
 */
function humanizeError(raw: string | null | undefined, fallback: string): string {
  const msg = (raw ?? "").trim();
  if (/[А-Яа-я]/.test(msg)) return msg;
  if (msg.includes("SUPABASE_SERVICE_ROLE_KEY")) {
    return "Системата още не е настроена докрай. Свържи се с човека, който поддържа таблото.";
  }
  return fallback;
}

export function NewArticleButton() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);

  const run = async () => {
    if (busy) return;
    setBusy(true);
    const tid = toast.loading("Избирам тема и пиша статия… (1–3 мин)");
    try {
      // Phase 1 — server auto-picks the next topic and writes the draft.
      const res = await fetch("/api/blog/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ auto: true }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        id?: number;
        title?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.id) {
        throw new Error(data.error ?? "Генерирането не мина. Опитай пак след малко.");
      }

      const title = data.title ?? "Нова статия";
      // The draft exists now — surface it before the (slower) image step.
      router.refresh();
      toast.loading(`Правя заглавно изображение за „${title}"… (1–10 мин)`, { id: tid });

      // Phase 2 — cover + hero images for the freshly written draft (submit,
      // then poll every 5s; see lib/blog-image-client).
      let imgErr: BlogImageError | null = null;
      try {
        await runBlogImages(data.id);
      } catch (e) {
        imgErr = e instanceof BlogImageError ? e : new BlogImageError((e as Error).message);
      }
      if (imgErr?.status === 402) {
        // The article was paid for, but the (separate, larger) image charge can't
        // be covered. Say so plainly instead of a generic "image failed".
        router.refresh();
        toast.error(
          humanizeError(
            imgErr.message,
            "Статията е готова, но няма средства за изображението. Захрани от „Баланс“.",
          ),
          { id: tid },
        );
        return;
      }
      if (imgErr) {
        // Non-fatal: the draft stands, just without a cover yet.
        router.refresh();
        // Say WHY (the server sends a plain-Bulgarian reason, e.g. kie.ai busy).
        const why = humanizeError(imgErr.message, "");
        toast.warning(
          `Статията „${title}" е готова, но изображението не се получи${why ? `: ${why}` : "."} Пробвай „Заглавно изображение" от картата.`,
          { id: tid, duration: 20_000 },
        );
        return;
      }

      router.refresh();
      toast.success(`Готово: „${title}" — нова чернова с изображение.`, { id: tid });
    } catch (e) {
      toast.error(
        humanizeError(
          (e as Error).message,
          "Генерирането не мина. Опитай пак след малко.",
        ),
        { id: tid },
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button size="sm" onClick={run} disabled={busy} aria-busy={busy}>
      {busy ? <Icons.loader className="animate-spin" /> : <Icons.sparkles />}
      {busy ? "Генерирам…" : "Нова статия"}
    </Button>
  );
}
