"use client";

/**
 * „Нова статия“ — the blog agent's brief form.
 *
 * Creates a DRAFT article: nothing reaches CloudCart until the operator goes
 * through the publish gate on the article card. Includes the agreed 12-week
 * seed calendar (one click fills the whole brief) and the free Bulgarian
 * keyword miner (Google Autocomplete).
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { useDialogA11y } from "@/components/ui/use-dialog-a11y";
import {
  CLUSTERS,
  POST_TYPES,
  SEED_CALENDAR,
  TYPE_GROUPS,
  type PostType,
} from "@/lib/blog-standard";

const TYPE_OPTIONS = Object.entries(POST_TYPES).map(([value, t]) => ({
  value: value as PostType,
  label: t.label,
}));

/**
 * Bulgarian-only errors (same idiom as post-card): already-Bulgarian server
 * messages pass through, known config errors get a friendly explanation,
 * raw English dev strings and network failures fall back to `fallback`.
 */
function humanizeError(raw: string | null | undefined, fallback: string): string {
  const msg = (raw ?? "").trim();
  if (/[А-Яа-я]/.test(msg)) return msg;
  if (msg.includes("SUPABASE_SERVICE_ROLE_KEY")) {
    return "Системата още не е настроена докрай. Свържи се с Anchor Media.";
  }
  return fallback;
}

export function NewArticleButton() {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Icons.pen /> Нова статия
      </Button>
      {open ? <ComposerModal onClose={() => setOpen(false)} /> : null}
    </>
  );
}

type KwBuckets = Record<"transactional" | "commercial" | "informational", string[]>;

function ComposerModal({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [topic, setTopic] = React.useState("");
  const [keyword, setKeyword] = React.useState("");
  const [type, setType] = React.useState<PostType>("guide");
  const [types, setTypes] = React.useState<string[]>([]);
  const [cluster, setCluster] = React.useState<string>("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [seed, setSeed] = React.useState("");
  const [kwBusy, setKwBusy] = React.useState(false);
  const [kwBuckets, setKwBuckets] = React.useState<KwBuckets | null>(null);

  const titleId = React.useId();
  const calendarId = React.useId();
  const topicId = React.useId();
  const keywordId = React.useId();
  const typeLabelId = React.useId();
  const clusterId = React.useId();
  const groupsLabelId = React.useId();
  // While the agent writes (busy), closing is blocked — Escape goes through
  // the same guard as the backdrop and the X button.
  const { panelRef, panelProps } = useDialogA11y({
    onClose: () => {
      if (!busy) onClose();
    },
    titleId,
  });

  const applySeedRow = (idx: number) => {
    const row = SEED_CALENDAR[idx];
    if (!row) return;
    setTopic(row.topic);
    setKeyword(row.keyword);
    setType(row.type);
    setTypes(row.types);
    setCluster(row.cluster);
  };

  const toggleType = (g: string) =>
    setTypes((cur) => (cur.includes(g) ? cur.filter((x) => x !== g) : [...cur, g]));

  const mine = async () => {
    if (kwBusy || !seed.trim()) return;
    setKwBusy(true);
    setKwBuckets(null);
    try {
      const res = await fetch("/api/blog/keywords", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seed: seed.trim() }),
      });
      const data = (await res.json()) as { ok?: boolean; buckets?: KwBuckets; error?: string };
      if (!res.ok || !data.ok || !data.buckets)
        throw new Error(data.error ?? "Търсенето не мина. Опитай пак след малко.");
      setKwBuckets(data.buckets);
    } catch (e) {
      setError(
        humanizeError(
          (e as Error).message,
          "Търсенето не мина. Опитай пак след малко.",
        ),
      );
    } finally {
      setKwBusy(false);
    }
  };

  const submit = async () => {
    if (busy || !topic.trim() || !keyword.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/blog/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          topic: topic.trim(),
          keyword: keyword.trim(),
          type,
          types_filter: types.length ? types : undefined,
          cluster: cluster || undefined,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok)
        throw new Error(data.error ?? "Генерирането не мина. Опитай пак след малко.");
      router.refresh();
      onClose();
    } catch (e) {
      setError(
        humanizeError(
          (e as Error).message,
          "Генерирането не мина. Опитай пак след малко.",
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/80 backdrop-blur-sm p-4 overflow-y-auto"
      onClick={() => !busy && onClose()}
    >
      <div
        ref={panelRef}
        {...panelProps}
        className="relative w-full max-w-2xl rounded-xl border border-line-strong bg-ink-2 shadow-2xl overflow-hidden my-8"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-line px-5 h-14">
          <div className="flex items-center gap-2">
            <Icons.pen className="size-4 text-brass" />
            <h2 id={titleId} className="text-sm font-normal text-cream">
              Нова статия (чернова)
            </h2>
          </div>
          <button
            onClick={() => !busy && onClose()}
            aria-label="Затвори"
            className="text-cream-faint hover:text-cream transition-colors cursor-pointer"
          >
            <Icons.x className="size-5" />
          </button>
        </header>

        <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
          <div>
            <label
              htmlFor={calendarId}
              className="text-[11px] uppercase tracking-wider text-cream-faint block mb-2"
            >
              От календара (по избор — попълва брифа с един клик)
            </label>
            <select
              id={calendarId}
              defaultValue=""
              onChange={(e) => e.target.value !== "" && applySeedRow(Number(e.target.value))}
              className="w-full rounded-md border border-line bg-surface/40 px-3 py-2 text-xs text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60 [color-scheme:dark]"
            >
              <option value="">— 12-седмичният план (24 теми) —</option>
              {SEED_CALENDAR.map((row, i) => (
                <option key={row.topic} value={i}>
                  Седм. {Math.floor(i / 2) + 1} · {row.topic}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor={topicId}
              className="text-[11px] uppercase tracking-wider text-cream-faint block mb-2"
            >
              Тема / работно заглавие
            </label>
            <input
              id={topicId}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="напр. Уиски за подарък: 7 идеи"
              className="w-full rounded-md border border-line bg-surface/40 px-3 py-2 text-xs text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60"
            />
          </div>

          <div>
            <label
              htmlFor={keywordId}
              className="text-[11px] uppercase tracking-wider text-cream-faint block mb-2"
            >
              Основна ключова дума
            </label>
            <input
              id={keywordId}
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="напр. уиски за подарък"
              className="w-full rounded-md border border-line bg-surface/40 px-3 py-2 text-xs text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <span
                id={typeLabelId}
                className="text-[11px] uppercase tracking-wider text-cream-faint block mb-2"
              >
                Тип статия
              </span>
              <div className="flex gap-2" role="group" aria-labelledby={typeLabelId}>
                {TYPE_OPTIONS.map((t) => (
                  <button
                    key={t.value}
                    onClick={() => setType(t.value)}
                    aria-pressed={type === t.value}
                    className={`rounded-md border px-3 py-1.5 text-xs transition-colors cursor-pointer ${
                      type === t.value
                        ? "border-brass/60 bg-brass/10 text-brass"
                        : "border-line bg-surface/40 text-cream-muted hover:border-line-strong"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label
                htmlFor={clusterId}
                className="text-[11px] uppercase tracking-wider text-cream-faint block mb-2"
              >
                Клъстър
              </label>
              <select
                id={clusterId}
                value={cluster}
                onChange={(e) => setCluster(e.target.value)}
                className="w-full rounded-md border border-line bg-surface/40 px-3 py-2 text-xs text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60 [color-scheme:dark]"
              >
                <option value="">—</option>
                {CLUSTERS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <span
              id={groupsLabelId}
              className="text-[11px] uppercase tracking-wider text-cream-faint block mb-2"
            >
              Продуктови типове (празно = сезонни по подразбиране)
            </span>
            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-labelledby={groupsLabelId}
            >
              {Object.keys(TYPE_GROUPS).map((g) => (
                <button
                  key={g}
                  onClick={() => toggleType(g)}
                  aria-pressed={types.includes(g)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] transition-colors cursor-pointer ${
                    types.includes(g)
                      ? "border-brass/60 bg-brass/10 text-brass"
                      : "border-line bg-surface/40 text-cream-muted hover:border-line-strong"
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-md border border-line bg-surface-2/40 p-3 space-y-2">
            <div className="flex items-center gap-2">
              <input
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && mine()}
                placeholder="начална дума за проучване, напр. „уиски“"
                aria-label="Начална дума за проучване на ключови думи"
                className="flex-1 rounded-md border border-line bg-surface/40 px-3 py-2 text-xs text-cream focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass/60"
              />
              <Button variant="ghost" size="sm" onClick={mine} disabled={kwBusy || !seed.trim()}>
                {kwBusy ? <Icons.loader className="animate-spin" /> : <Icons.search />}
                Намери
              </Button>
            </div>
            {kwBuckets ? (
              <div className="space-y-1.5">
                {(
                  [
                    ["informational", "📖 Информационни (блог злато)"],
                    ["commercial", "🛒 Комерсиални"],
                    ["transactional", "💰 Транзакционни"],
                  ] as const
                ).map(([k, label]) =>
                  kwBuckets[k].length ? (
                    <div key={k}>
                      <div className="text-[10px] text-cream-faint mb-1">{label}</div>
                      <div className="flex flex-wrap gap-1">
                        {kwBuckets[k].slice(0, 12).map((kw) => (
                          <button
                            key={kw}
                            onClick={() => setKeyword(kw)}
                            title="Използвай като ключова дума"
                            className="rounded-full border border-line bg-surface/40 px-2 py-0.5 text-[11px] text-cream-muted hover:border-brass/60 hover:text-brass transition-colors cursor-pointer"
                          >
                            {kw}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null,
                )}
              </div>
            ) : (
              <p className="text-[10px] text-cream-faint">
                Безплатно проучване през Google Autocomplete (BG) — клик върху дума я прави
                основна.
              </p>
            )}
          </div>

          {busy ? (
            <div
              role="status"
              className="rounded-md border border-brass/30 bg-brass/5 p-3 text-xs text-cream-muted"
            >
              <Icons.loader className="inline size-3.5 mr-1.5 text-brass animate-spin" />
              Клод пише {POST_TYPES[type].min}–{POST_TYPES[type].max} думи на български…
              обикновено 1–3 минути. Не затваряй прозореца.
            </div>
          ) : null}

          {error ? (
            <div
              role="alert"
              className="rounded-md border border-danger/30 bg-danger/5 p-3 text-xs text-cream-muted"
            >
              <Icons.x className="inline size-3.5 mr-1.5 text-danger" />
              {error}
            </div>
          ) : null}
        </div>

        <footer className="border-t border-line px-5 py-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[10px] text-cream-faint">
            AI пише чернова → човек преглежда → публикуване само през одобрение.
          </p>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
              Откажи
            </Button>
            <Button size="sm" onClick={submit} disabled={busy || !topic.trim() || !keyword.trim()}>
              {busy ? <Icons.loader className="animate-spin" /> : <Icons.sparkles />}
              Генерирай чернова
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
}
