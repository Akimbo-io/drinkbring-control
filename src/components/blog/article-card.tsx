"use client";

/**
 * One generated article: status, review-gate warnings, CloudCart fields,
 * live preview (iframe srcdoc), copy-ready HTML, and the action row —
 * hero image → review flip → publish gate (confirmed + master env switch).
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import type { BlogPostRow } from "@/lib/blog";

const STATUS_META: Record<BlogPostRow["status"], { label: string; tone: "neutral" | "warning" | "success" }> = {
  draft: { label: "чернова", tone: "neutral" },
  in_review: { label: "за преглед", tone: "warning" },
  published: { label: "публикувана", tone: "success" },
};

function previewDoc(body: string): string {
  return (
    "<!doctype html><html lang='bg'><head><meta charset='utf-8'></head>" +
    "<body style='background:#fff;font-family:-apple-system,Segoe UI,Arial,sans-serif;padding:20px;margin:0'>" +
    body +
    "</body></html>"
  );
}

export function ArticleCard({ post }: { post: BlogPostRow }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);

  const status = STATUS_META[post.status];
  const warnings = post.warnings ?? [];

  const call = async (
    label: string,
    input: { url: string; method?: string; body?: unknown },
  ): Promise<Record<string, unknown> | null> => {
    if (busy) return null;
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(input.url, {
        method: input.method ?? "POST",
        headers: { "content-type": "application/json" },
        body: input.body !== undefined ? JSON.stringify(input.body) : undefined,
      });
      const data = (await res.json()) as Record<string, unknown>;
      if (!res.ok) throw new Error((data.error as string) ?? `HTTP ${res.status}`);
      return data;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy(null);
    }
  };

  const generateHero = async () => {
    setNotice("Генерира се заглавно изображение (1–4 мин)…");
    const data = await call("hero", { url: `/api/blog/${post.id}/image` });
    if (data?.ok) {
      setNotice(null);
      router.refresh();
    }
  };

  const flipStatus = async (next: "draft" | "in_review") => {
    const data = await call("status", {
      url: `/api/blog/${post.id}`,
      method: "PATCH",
      body: { status: next },
    });
    if (data?.ok) router.refresh();
  };

  const publish = async () => {
    if (
      !window.confirm(
        `Публикуване на „${post.title}“ в CloudCart (Marketing → Blog)?\n\nСтатията ще е НЕАКТИВНА — активира се ръчно в админа след финален преглед.`,
      )
    ) {
      return;
    }
    const data = await call("publish", {
      url: `/api/blog/${post.id}/publish`,
      body: { confirmed: true },
    });
    if (!data) return;
    if (data.dry_run) {
      setNotice(
        "Тестов режим: публикуването е изключено (BLOG_PUBLISH_ENABLED). Планът е валиден — нищо не е изпратено.",
      );
    } else if (data.ok) {
      setNotice(`✓ В CloudCart като неактивна статия (post ${String(data.cloudcart_post_id)}).`);
      router.refresh();
    }
  };

  const discard = async () => {
    if (!window.confirm(`Изтриване на черновата „${post.title}“?`)) return;
    const data = await call("delete", { url: `/api/blog/${post.id}`, method: "DELETE" });
    if (data?.ok) router.refresh();
  };

  const copyHtml = async () => {
    try {
      await navigator.clipboard.writeText(post.body_html);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Копирането се провали — селектирай ръчно от прегледа.");
    }
  };

  return (
    <div className="rounded-md border border-line bg-surface-2/40">
      <button
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-start justify-between gap-3 p-4 text-left cursor-pointer"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm text-cream font-medium leading-snug">{post.title}</span>
            <Badge tone={status.tone}>{status.label}</Badge>
            {warnings.length > 0 && post.status !== "published" ? (
              <Badge tone="warning">{warnings.length} предупр.</Badge>
            ) : null}
            {post.cover_image_url ? <Badge tone="brass">визуал</Badge> : null}
          </div>
          <div className="flex items-center gap-2 mt-1.5 text-[11px] text-cream-faint flex-wrap">
            <span className="mono-num">{post.word_count} думи</span>
            <span>·</span>
            <span>{post.post_type}</span>
            {post.cluster ? (
              <>
                <span>·</span>
                <span>{post.cluster}</span>
              </>
            ) : null}
            <span>·</span>
            <span>„{post.keyword}“</span>
            <span>·</span>
            <span>
              {new Date(post.created_at).toLocaleDateString("bg-BG", {
                day: "numeric",
                month: "short",
              })}
            </span>
          </div>
        </div>
        <Icons.chevronDown
          className={`size-4 text-cream-faint shrink-0 mt-1 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open ? (
        <div className="border-t border-line p-4 space-y-4">
          {warnings.length > 0 ? (
            <div className="space-y-1.5">
              {warnings.map((w) => (
                <div
                  key={w}
                  className="rounded-md border-l-2 border-warning bg-warning/5 px-3 py-2 text-[11px] text-cream-muted"
                >
                  ⚠ {w}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-success">✓ Преминава прегледа по стандарта.</p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-[11px]">
            <Field label="URL slug" value={post.slug} />
            <Field label="Категория" value={post.category ?? "—"} />
            <Field label="SEO заглавие" value={post.meta_title ?? "—"} />
            <Field label="Тагове" value={(post.tags ?? []).join(", ") || "—"} />
            <div className="sm:col-span-2">
              <Field label="SEO описание" value={post.meta_description ?? "—"} />
            </div>
            {post.cloudcart_post_id ? (
              <Field label="CloudCart post" value={`#${post.cloudcart_post_id}`} />
            ) : null}
          </div>

          <iframe
            srcDoc={previewDoc(post.body_html)}
            sandbox=""
            title={`Преглед: ${post.title}`}
            className="w-full h-[480px] rounded-md border border-line bg-white"
          />

          {notice ? (
            <div className="rounded-md border border-brass/30 bg-brass/5 p-3 text-xs text-cream-muted">
              {busy ? <Icons.loader className="inline size-3.5 mr-1.5 text-brass animate-spin" /> : null}
              {notice}
            </div>
          ) : null}
          {error ? (
            <div className="rounded-md border border-danger/30 bg-danger/5 p-3 text-xs text-cream-muted">
              <Icons.x className="inline size-3.5 mr-1.5 text-danger" />
              {error}
            </div>
          ) : null}

          <div className="flex items-center gap-2 flex-wrap">
            {post.status !== "published" ? (
              <>
                {!post.cover_image_url ? (
                  <Button variant="ghost" size="sm" onClick={generateHero} disabled={!!busy}>
                    {busy === "hero" ? <Icons.loader className="animate-spin" /> : <Icons.image />}
                    Заглавно изображение
                  </Button>
                ) : null}
                {post.status === "draft" ? (
                  <Button variant="ghost" size="sm" onClick={() => flipStatus("in_review")} disabled={!!busy}>
                    <Icons.eye /> За преглед
                  </Button>
                ) : (
                  <Button variant="ghost" size="sm" onClick={() => flipStatus("draft")} disabled={!!busy}>
                    <Icons.pen /> Обратно в чернова
                  </Button>
                )}
                <Button size="sm" onClick={publish} disabled={!!busy}>
                  {busy === "publish" ? <Icons.loader className="animate-spin" /> : <Icons.upload />}
                  Публикувай в CloudCart
                </Button>
                <Button variant="ghost" size="sm" onClick={discard} disabled={!!busy}>
                  <Icons.trash /> Изтрий
                </Button>
              </>
            ) : null}
            <Button variant="ghost" size="sm" onClick={copyHtml}>
              {copied ? <Icons.check /> : <Icons.copy />}
              {copied ? "Копирано" : "Копирай HTML"}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2 min-w-0">
      <span className="text-cream-faint shrink-0">{label}:</span>
      <span className="text-cream-muted truncate" title={value}>
        {value}
      </span>
    </div>
  );
}
