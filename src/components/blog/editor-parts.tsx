"use client";

/**
 * Small pieces of the blog edit window: the Google result preview, the tag
 * chips, the autosave status line and the catalog picker used by „Смени
 * продукта“ and „Смени корицата“.
 */
import * as React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Icons } from "@/components/ui/icons";

/** How the article shows up as a Google result (title cut at ~60 chars like Google does). */
export function GooglePreview({
  title,
  description,
  slug,
}: {
  title: string;
  description: string;
  slug: string;
}) {
  const t = title.trim() || "Без заглавие";
  const shown = t.length > 62 ? `${t.slice(0, 60).trimEnd()}…` : t;
  const d = description.trim();
  const shownD = d.length > 162 ? `${d.slice(0, 158).trimEnd()}…` : d;
  return (
    <div className="rounded-lg border border-line bg-white px-3.5 py-3 font-[Arial,sans-serif]" aria-label="Преглед в Google">
      <div className="truncate text-[12px] text-[#4d5156]">drinkbring.com › article › {slug || "…"}</div>
      <div className="mt-0.5 text-[17px] leading-snug text-[#1a0dab]">{shown}</div>
      <div className="mt-1 text-[13px] leading-[1.45] text-[#4d5156]">
        {shownD || <span className="italic text-[#70757a]">Няма описание, Google ще вземе откъс от текста.</span>}
      </div>
    </div>
  );
}

/** Tags as removable chips + one input (Enter or comma adds). Value is the comma list. */
export function TagChips({
  value,
  onChange,
  inputId,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  inputId: string;
  disabled?: boolean;
}) {
  const tags = value
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const [draft, setDraft] = React.useState("");
  const add = () => {
    const t = draft.trim().replace(/,+$/, "");
    if (!t) return;
    if (!tags.some((x) => x.toLowerCase() === t.toLowerCase())) onChange([...tags, t].join(", "));
    setDraft("");
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-line-strong bg-surface px-2 py-1.5 focus-within:border-brass">
      {tags.map((t) => (
        <span key={t} className="inline-flex items-center gap-1 rounded-full bg-surface-2 py-1 pl-2.5 pr-1 text-[12px] text-cream">
          {t}
          <button
            type="button"
            aria-label={`Махни таг ${t}`}
            disabled={disabled}
            onClick={() => onChange(tags.filter((x) => x !== t).join(", "))}
            className="inline-flex size-5 cursor-pointer items-center justify-center rounded-full text-cream-faint hover:bg-surface-3 hover:text-cream"
          >
            <Icons.x className="size-3" />
          </button>
        </span>
      ))}
      <input
        id={inputId}
        value={draft}
        disabled={disabled}
        onChange={(e) => {
          const v = e.target.value;
          if (v.endsWith(",")) {
            setDraft(v);
            setTimeout(add, 0);
          } else setDraft(v);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          } else if (e.key === "Backspace" && !draft && tags.length) {
            onChange(tags.slice(0, -1).join(", "));
          }
        }}
        onBlur={add}
        placeholder={tags.length ? "+ таг" : "напиши таг и натисни Enter"}
        className="min-w-[90px] flex-1 bg-transparent py-1 text-[13px] text-cream placeholder:text-cream-faint focus:outline-none"
      />
    </div>
  );
}

export type SaveState =
  | { kind: "idle" }
  | { kind: "dirty" }
  | { kind: "saving" }
  | { kind: "saved"; at: Date }
  | { kind: "error"; message: string }
  | { kind: "conflict"; message: string };

/** One quiet line in the header: is everything stored? */
export function SaveStatus({ state, autosave }: { state: SaveState; autosave: boolean }) {
  const base = "flex shrink-0 items-center gap-1.5 text-[12px]";
  if (state.kind === "saving")
    return (
      <span role="status" className={`${base} text-cream-faint`}>
        <Icons.loader className="size-3.5 animate-spin" /> Запазва се…
      </span>
    );
  if (state.kind === "dirty")
    return (
      <span role="status" className={`${base} text-warning`}>
        {autosave ? "Запазва се след малко…" : "Има незапазени промени"}
      </span>
    );
  if (state.kind === "saved")
    return (
      <span role="status" className={`${base} text-success`}>
        <Icons.check className="size-3.5" /> Всичко е запазено,{" "}
        {state.at.toLocaleTimeString("bg-BG", { hour: "2-digit", minute: "2-digit" })}
      </span>
    );
  if (state.kind === "error" || state.kind === "conflict")
    return (
      <span role="alert" className={`${base} text-danger`}>
        <Icons.alert className="size-3.5" /> Не е запазено
      </span>
    );
  return autosave ? (
    <span className={`${base} text-cream-faint`}>Запазва се само</span>
  ) : null;
}

export type PickedProduct = { url: string; image: string; name: string; price?: number | null };

type SearchRow = { name: string; image: string | null; url: string | null; price: number | null };

/**
 * A catalog picker: optional quick picks (e.g. the photos of the products in
 * the article) + live search over our catalog (/api/products/search).
 */
export function ProductPicker({
  open,
  onOpenChange,
  title,
  description,
  quickPicks = [],
  quickLabel,
  busy,
  onPick,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description: string;
  quickPicks?: PickedProduct[];
  quickLabel?: string;
  busy?: boolean;
  onPick: (p: PickedProduct) => void;
}) {
  const [q, setQ] = React.useState("");
  const [rows, setRows] = React.useState<SearchRow[]>([]);
  const [loading, setLoading] = React.useState(false);
  // Photos the shop no longer has: such a product can't go into an article.
  const [dead, setDead] = React.useState<Set<string>>(() => new Set());
  const inputId = React.useId();

  React.useEffect(() => {
    if (!open) {
      setQ("");
      setRows([]);
    }
  }, [open]);

  React.useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setRows([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/products/search?q=${encodeURIComponent(term)}`);
        const data = (await res.json()) as { products?: SearchRow[] };
        if (!cancelled) setRows((data.products ?? []).filter((p) => p.url && p.image));
      } catch {
        if (!cancelled) setRows([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q]);

  // A plain render function (not a nested component), so rows and their photos
  // are not re-mounted on every keystroke in the search box.
  const row = (p: PickedProduct) => {
    const missing = dead.has(p.image);
    return (
      <button
        key={p.url + p.image}
        type="button"
        disabled={busy || missing}
        onClick={() => onPick(p)}
        className="flex w-full cursor-pointer items-center gap-3 rounded-lg border border-transparent p-2 text-left transition-colors hover:border-line hover:bg-surface-2 disabled:cursor-default disabled:opacity-50 disabled:hover:border-transparent disabled:hover:bg-transparent"
      >
        {missing ? (
          <span className="flex size-12 shrink-0 items-center justify-center rounded-md border border-line bg-surface-2 text-cream-faint">
            <Icons.image className="size-4" />
          </span>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- catalog photos
          <img
            src={p.image}
            alt=""
            onError={() => setDead((s) => new Set(s).add(p.image))}
            className="size-12 shrink-0 rounded-md border border-line bg-white object-contain"
          />
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] text-cream">{p.name}</span>
          {missing ? (
            <span className="text-[12px] text-warning">Снимката липсва в магазина</span>
          ) : p.price != null ? (
            <span className="mono-num text-[12px] text-cream-faint">{Number(p.price).toFixed(2)} €</span>
          ) : null}
        </span>
      </button>
    );
  };

  return (
    <Dialog.Root open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70] bg-ink/70 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[70] flex max-h-[80dvh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-line-strong bg-ink-2 shadow-2xl">
          <header className="flex h-14 shrink-0 items-center justify-between border-b border-line px-5">
            <Dialog.Title className="text-sm font-medium text-cream">{title}</Dialog.Title>
            <Dialog.Close asChild>
              <button aria-label="Затвори" disabled={busy} className="-m-2.5 cursor-pointer p-2.5 text-cream-faint hover:text-cream">
                <Icons.x className="size-5" />
              </button>
            </Dialog.Close>
          </header>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
            <Dialog.Description className="text-[12px] leading-relaxed text-cream-muted">{description}</Dialog.Description>
            {quickPicks.length > 0 ? (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint">{quickLabel}</p>
                {quickPicks.map(row)}
              </div>
            ) : null}
            <div className="space-y-2">
              <label htmlFor={inputId} className="text-[11px] font-semibold uppercase tracking-[0.14em] text-cream-faint">
                Търси в каталога
              </label>
              <div className="relative">
                <Icons.search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cream-faint" />
                <input
                  id={inputId}
                  autoFocus
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="напр. просеко, Macallan, джин"
                  className="w-full rounded-md border border-line-strong bg-surface py-2 pl-9 pr-3 text-[13px] text-cream focus:border-brass focus:outline-none"
                />
              </div>
              {loading ? <p className="text-[12px] text-cream-faint">Търся…</p> : null}
              {!loading && q.trim().length >= 2 && rows.length === 0 ? (
                <p className="text-[12px] text-cream-faint">Няма продукт със снимка за „{q.trim()}“.</p>
              ) : null}
              <div className="space-y-1">
                {rows.map((r) => row({ url: r.url as string, image: r.image as string, name: r.name, price: r.price }))}
              </div>
            </div>
          </div>
          {busy ? (
            <div className="flex items-center gap-2 border-t border-line px-5 py-3 text-[12px] text-cream-muted">
              <Icons.loader className="size-3.5 animate-spin text-brass" /> Подготвям…
            </div>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
