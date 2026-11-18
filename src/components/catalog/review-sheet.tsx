"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/input";
import { Icons } from "@/components/ui/icons";
import { Table, THead, TBody, Tr, Th, Td } from "@/components/ui/table";
import { eur } from "@/lib/format";
import { toMetaDescription } from "@/lib/seo-text";
import { stockNotice } from "@/lib/catalog-stock";
import { resolveCategoryId, applyCategoryNamePrefix } from "@/lib/category-map";
import type { CcCategory } from "@/lib/cloudcart";
import type { DuplicateMatch } from "@/lib/catalog-dedup";
import { oldProductLabel } from "@/lib/product-window";
import { CategorySelect } from "@/components/catalog/category-select";
import { ProductThumb } from "@/components/ui/product-thumb";
import { CheckBox } from "@/components/catalog/check-box";
import { ReviewSelectionBar } from "@/components/catalog/review-selection-bar";
import {
  readStored,
  saveState,
  clearReview,
  rowGroup,
  rowDrift,
  rowHasContent,
  rowVolume,
  dedupState,
  flaggedImages,
  type ReviewRow,
  type ReviewState,
  type RowStatus,
  type RowGroup,
} from "@/lib/sheet-review-store";
import { runAsyncScene, ScenePollFailure, type SceneDriverResult } from "@/lib/scene-poll";

/* ---------------------------------------------------------------------------
   Async scene (kie.ai). Submit once, then poll every ~5s until ready, failed,
   or the 8-minute ceiling (src/lib/scene-poll.ts). Each request is short, so a
   slow kie render never times out a request. `sourceRef` is the same source the
   fast slides used, so the bottle stays consistent.
--------------------------------------------------------------------------- */
async function generateSceneAsync(
  product: { name: string; sku?: string | null; category?: string | null },
  productId: number | null,
  sourceRef: string | undefined,
): Promise<SceneDriverResult> {
  type Resp = {
    ok?: boolean;
    error?: string;
    taskId?: string;
    refUsed?: string;
    sourceImage?: string;
    status?: "pending" | "ready";
    url?: string;
  };
  const post = async (payload: Record<string, unknown>) => {
    const res = await fetch("/api/catalog/generate-images", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ product, productId, ...payload }),
    });
    const data = (await res.json().catch(() => null)) as Resp | null;
    return { res, data };
  };
  return runAsyncScene({
    submit: async () => {
      const { res, data } = await post({ mode: "scene-submit", ...(sourceRef ? { sourceRef } : {}) });
      if (!res.ok || !data?.ok || !data.taskId) throw new Error(data?.error || `HTTP ${res.status}`);
      return { taskId: data.taskId, refUsed: data.refUsed, sourceImage: data.sourceImage };
    },
    poll: async (taskId) => {
      const { res, data } = await post({ mode: "scene-poll", taskId });
      if (res.ok && data?.ok) {
        if (data.status === "ready" && data.url) return { status: "ready", url: data.url };
        return { status: "pending" };
      }
      // Our route answered with a reason (kie failed, not allowed, ...): final.
      // A bare HTTP error with no JSON (gateway blip, cold start) is retried.
      if (data?.error || res.status === 401 || res.status === 402) {
        throw new ScenePollFailure(data?.error || `HTTP ${res.status}`);
      }
      throw new Error(`HTTP ${res.status}`);
    },
  });
}

/* ---------------------------------------------------------------------------
   Status presentation
--------------------------------------------------------------------------- */
const STATUS: Record<
  RowStatus,
  { label: string; tone: React.ComponentProps<typeof Badge>["tone"]; spin?: boolean }
> = {
  pending: { label: "Чака", tone: "neutral" },
  describing: { label: "Пиша описание", tone: "brass", spin: true },
  review: { label: "Прегледай", tone: "warning" },
  creating: { label: "Създавам", tone: "brass", spin: true },
  created: { label: "Създаден", tone: "success" },
  error: { label: "Грешка", tone: "danger" },
};

function StatusBadge({ status }: { status: RowStatus }) {
  const s = STATUS[status];
  return (
    <Badge tone={s.tone} className="whitespace-nowrap">
      {s.spin ? (
        <Icons.loader className="size-3 animate-spin" />
      ) : status === "created" ? (
        <Icons.check className="size-3" />
      ) : null}
      {s.label}
    </Badge>
  );
}

/* ---------------------------------------------------------------------------
   Grouping (layout „Б") — rows are shown in piles by what to do with them,
   the most actionable on top, so Frina's already-in-shop changes never drown
   among hundreds of new products.
--------------------------------------------------------------------------- */
const GROUP_ORDER: RowGroup[] = ["changed", "ready", "new", "possible", "duplicate", "existing", "created"];

const GROUP_META: Record<
  RowGroup,
  { title: string; hint?: string; dot: string }
> = {
  changed: {
    title: "Вече в магазина, с промяна",
    hint: "цена или наличност се различава от файла",
    dot: "bg-warning",
  },
  ready: {
    title: "Готови за одобрение",
    hint: "описанието и снимките са готови",
    dot: "bg-success",
  },
  new: { title: "Нови продукти", hint: "още ги няма в магазина", dot: "bg-brass" },
  possible: {
    title: "Възможен дубликат",
    hint: "прилича на продукт от магазина, провери преди да създадеш",
    dot: "bg-warning/60",
  },
  duplicate: {
    title: "Дубликати",
    hint: "вече ги има в магазина, под друго име или без Код. Не ги създавай",
    dot: "bg-cream-muted",
  },
  existing: {
    title: "Вече в магазина, без промяна",
    hint: "вече са качени, не ги създавай наново",
    dot: "bg-cream-faint",
  },
  created: { title: "Създадени", dot: "bg-success" },
};

/** A full-width heading row that introduces a group inside the ledger. */
function SectionHeaderRow({
  group,
  count,
  colSpan,
}: {
  group: RowGroup;
  count: number;
  colSpan: number;
}) {
  const m = GROUP_META[group];
  return (
    <Tr className="hover:bg-transparent">
      <Td colSpan={colSpan} className="bg-surface-2/60 py-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-1">
          <span className={cn("size-2 shrink-0 rounded-full", m.dot)} />
          <span className="text-[13px] font-semibold text-cream">{m.title}</span>
          <span className="tabular-nums text-[12px] text-cream-faint">· {count}</span>
          {m.hint ? (
            <span className="text-[11px] text-cream-faint">({m.hint})</span>
          ) : null}
          {group === "changed" ? (
            // The day-fresh comparison of these rows with the live shop.
            <Link
              href="/catalog/queue?tab=za-redakcia"
              className="ml-auto inline-flex min-h-9 items-center gap-1 rounded-md px-1.5 text-[12px] font-medium text-brass underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
            >
              Виж в „За редакция“ <Icons.chevronRight className="size-3.5" />
            </Link>
          ) : null}
        </div>
      </Td>
    </Tr>
  );
}

/** One switchable pill in the group filter bar. Real button (keyboard + SR),
 *  ≥44px hit height, active state carried by border+background+weight, not the
 *  dot colour alone. */
function GroupTab({
  label,
  count,
  dot,
  active,
  onClick,
}: {
  label: string;
  count: number;
  /** Tailwind bg-* class for the group's colour dot; omitted on „Всички". */
  dot?: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3 text-[12.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
        active
          ? "border-brass/50 bg-brass/10 font-semibold text-cream"
          : "border-line bg-surface text-cream-muted hover:border-cream-faint hover:bg-surface-2 hover:text-cream",
      )}
    >
      {dot ? <span className={cn("size-2 shrink-0 rounded-full", dot)} /> : null}
      <span className="whitespace-nowrap">{label}</span>
      <span className="tabular-nums text-[11px] text-cream-faint">{count}</span>
    </button>
  );
}

/* ---------------------------------------------------------------------------
   Inline editable cell
--------------------------------------------------------------------------- */
function CellInput({
  value,
  onChange,
  type = "text",
  align = "left",
  placeholder,
  disabled,
  maxLength,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  type?: "text" | "number";
  align?: "left" | "right";
  placeholder?: string;
  disabled?: boolean;
  maxLength?: number;
  className?: string;
}) {
  return (
    <input
      type={type}
      inputMode={type === "number" ? "decimal" : undefined}
      step={type === "number" ? "0.01" : undefined}
      min={type === "number" ? "0" : undefined}
      value={value}
      placeholder={placeholder}
      disabled={disabled}
      maxLength={maxLength}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        "w-full rounded-md border border-line/40 bg-surface-2/30 px-2 py-1.5 text-[13px] text-cream sm:border-transparent sm:bg-transparent",
        "transition-colors placeholder:text-cream-faint",
        "hover:border-line hover:bg-surface-2",
        "focus:border-brass focus:bg-surface focus:outline-none",
        "disabled:cursor-default disabled:opacity-100 disabled:border-transparent disabled:bg-transparent disabled:hover:border-transparent disabled:hover:bg-transparent",
        align === "right" && "text-right mono-num",
        className,
      )}
    />
  );
}

/* ---------------------------------------------------------------------------
   Main
--------------------------------------------------------------------------- */
export function ReviewSheet({
  categories,
  batchId,
  initialState,
}: {
  categories: CcCategory[];
  /** Set when this screen is a SAVED batch opened from /catalog/queue (Frina's
   *  side). The working state then lives on the server, not sessionStorage: it's
   *  seeded from `initialState` and every edit is saved back to the batch. */
  batchId?: string;
  /** The batch's stored ReviewState, passed from the server page. */
  initialState?: ReviewState;
}) {
  const router = useRouter();
  const isBatch = !!batchId;
  // undefined = not loaded yet, null = nothing to review, object = loaded.
  const [state, setState] = React.useState<ReviewState | null | undefined>(undefined);
  // Bulk selection (row ids), the ledger search, the „Скрити" view and the
  // duplicate re-check. All local UI state; the rows themselves only change
  // through patchRow.
  const [selected, setSelected] = React.useState<Set<string>>(() => new Set());
  const [query, setQuery] = React.useState("");
  const [showHidden, setShowHidden] = React.useState(false);
  const [checking, setChecking] = React.useState(false);
  // The one row whose review drawer is open. One at a time by design: the panel
  // is a focus mode over the ledger, not an inline accordion.
  const [openId, setOpenId] = React.useState<string | null>(null);
  // Row awaiting a "create anyway?" confirm because it looks like a duplicate.
  const [dupConfirmId, setDupConfirmId] = React.useState<string | null>(null);
  // Which group the ledger is filtered to, or "all". Lets the operator jump
  // straight to „с промяна" without scrolling past hundreds of new rows.
  const [groupFilter, setGroupFilter] = React.useState<RowGroup | "all">("all");
  // „Запази за Фрина" dialog (operator side only): title + optional note, then
  // the saved batch id so the button can offer to open the queue.
  const [saveOpen, setSaveOpen] = React.useState(false);
  // Show only rows flagged with a problem — a quick way to work the issues among
  // hundreds of rows. Independent of the group filter above.
  const [flaggedOnly, setFlaggedOnly] = React.useState(false);

  // Load once, on mount. A saved batch is seeded straight from the server prop
  // (no sessionStorage). Otherwise read the browser store, which isn't available
  // during SSR, so this one-time read into state must happen post-mount (doing
  // it in a render/initializer would cause a hydration mismatch).
  React.useEffect(() => {
    if (isBatch) {
      const next = initialState ?? null;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time seed from server prop
      setState(next);
      const firstPending = next?.rows.find((r) => r.status !== "created" && !r.hidden);
      if (firstPending) setOpenId(firstPending.id);
      return;
    }
    const stored = readStored();
    let next: ReviewState | null = null;
    if (stored?.kind === "state") {
      next = { rows: stored.rows, mapping: stored.mapping, fileName: stored.fileName };
    } else if (stored?.kind === "parsed") {
      // Fresh hand-off from the upload card: initialise review rows.
      next = {
        rows: stored.rows.map((r, i) => {
          const categoryId = resolveCategoryId(r.category, r.country, r.name);
          // Live-catalog naming convention: lead with the Bulgarian type word
          // („Водка Beluga“, „Бяло вино Manzanos“). Applied once here so the
          // reviewer sees exactly the name that will be created; still editable.
          const catName = categories.find((c) => c.id === categoryId)?.name;
          return {
            id: `r${i}`,
            name: applyCategoryNamePrefix(r.name, catName),
            sku: r.sku,
            category: r.category,
            brand: r.brand,
            categoryId,
            price: r.price,
            quantity: r.quantity,
            live: r.live,
            specs: r.specs,
            duplicate: r.duplicate ?? null,
            alternatives: r.alternatives ?? [],
            status: "pending" as const,
            description: "",
            subheading: "",
          };
        }),
        mapping: stored.mapping,
        fileName: stored.fileName,
      };
    }
    setState(next);
    // Open the first unreviewed product straight away — you land on this page to
    // work through the sheet, so the drawer is the destination, not a detour.
    const firstPending = next?.rows.find((r) => r.status !== "created" && !r.hidden);
    if (firstPending) setOpenId(firstPending.id);
    // `categories` is intentionally NOT a dependency: it's a mount-stable server
    // prop, and re-running this one-time init would wipe the operator's edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist on every change so a refresh restores the same view. A saved batch
  // writes back to the server (debounced, so a burst of edits is one request);
  // the working copy on /catalog/review still uses sessionStorage.
  React.useEffect(() => {
    if (!state) return;
    if (!isBatch) {
      saveState(state);
      return;
    }
    const h = setTimeout(() => {
      void fetch(`/api/catalog/review-batches/${batchId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ state }),
      }).catch(() => {});
    }, 700);
    return () => clearTimeout(h);
  }, [state, isBatch, batchId]);

  const patchRow = React.useCallback((id: string, patch: Partial<ReviewRow>) => {
    setState((prev) =>
      prev ? { ...prev, rows: prev.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) } : prev,
    );
  }, []);

  // Merge a few image slots into a row without clobbering ones already filled.
  const patchSlots = React.useCallback(
    (id: string, slots: Partial<Record<"clean" | "scene" | "brand", string>>) => {
      setState((prev) =>
        prev
          ? {
              ...prev,
              rows: prev.rows.map((r) =>
                r.id === id ? { ...r, imageSlots: { ...r.imageSlots, ...slots } } : r,
              ),
            }
          : prev,
      );
    },
    [],
  );

  /* --- hide / restore / mark: flags on the review rows, never a delete --- */
  // „Премахни" only sets `hidden` on the row (kept in the batch JSON, listed
  // under „Скрити", restorable). Nothing is deleted and the shop is not touched.
  const restoreRows = React.useCallback(
    (ids: string[]) => {
      for (const id of ids) patchRow(id, { hidden: false, hiddenAt: undefined });
    },
    [patchRow],
  );

  const hideRows = React.useCallback(
    (ids: string[]) => {
      if (!ids.length) return;
      const at = new Date().toISOString();
      for (const id of ids) patchRow(id, { hidden: true, hiddenAt: at });
      setSelected((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
      setOpenId((cur) => (cur && ids.includes(cur) ? null : cur));
      toast(
        ids.length === 1 ? "Редът е скрит от списъка" : `${ids.length} реда са скрити от списъка`,
        {
          description: "Нищо не е изтрито. Виж ги в „Скрити“.",
          action: { label: "Върни", onClick: () => restoreRows(ids) },
        },
      );
    },
    [patchRow, restoreRows],
  );

  const markRows = React.useCallback(
    (ids: string[], mark: "duplicate" | "not-duplicate") => {
      if (!ids.length) return;
      // Remember each row's previous call so „Върни" puts exactly that back.
      const before = new Map(
        ids.map((id) => [id, state?.rows.find((r) => r.id === id)?.dedupMark] as const),
      );
      for (const id of ids) patchRow(id, { dedupMark: mark });
      setSelected(new Set());
      const n = ids.length;
      toast(
        mark === "duplicate"
          ? n === 1
            ? "Маркиран като дубликат"
            : `${n} реда са маркирани като дубликати`
          : n === 1
            ? "Отбелязан като нов продукт"
            : `${n} реда са отбелязани като нови`,
        {
          description:
            mark === "duplicate"
              ? "Преместени са в „Дубликати“ и няма да бъдат създадени."
              : "Преместени са в „Нови продукти“.",
          action: {
            label: "Върни",
            onClick: () => {
              for (const [id, prev] of before) patchRow(id, { dedupMark: prev });
            },
          },
        },
      );
    },
    [patchRow, state],
  );

  /* --- re-run the duplicate check against the live shop (read-only) --- */
  // For rows already in a review, including batches saved before the stricter
  // name rules. The server only READS the shop; the answer is applied here.
  const recheckDuplicates = React.useCallback(async () => {
    if (!state || checking) return;
    const rows = state.rows.filter((r) => r.status !== "created");
    if (!rows.length) return;
    setChecking(true);
    try {
      const res = await fetch("/api/catalog/dedup-check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          rows: rows.map((r) => ({ id: r.id, name: r.name, sku: r.sku, volume: rowVolume(r) })),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        results?: Array<{
          id: string;
          duplicate: DuplicateMatch | null;
          alternatives: DuplicateMatch[];
          live?: ReviewRow["live"];
        }>;
        source?: "live" | "mirror";
        error?: string;
      };
      if (!res.ok || !data.results) throw new Error(data.error || `HTTP ${res.status}`);
      let same = 0;
      let possible = 0;
      for (const r of data.results) {
        const patch: Partial<ReviewRow> = { duplicate: r.duplicate, alternatives: r.alternatives };
        // `live` absent = the Код check couldn't run this time: keep what we had.
        if (r.live !== undefined) patch.live = r.live;
        patchRow(r.id, patch);
        if (r.live) continue;
        if (r.duplicate?.verdict === "same") same++;
        else if (r.duplicate) possible++;
      }
      toast.success("Проверката за дубликати е готова", {
        description:
          `${same} вече са в магазина, ${possible} за преглед.` +
          (data.source === "mirror" ? " Имената са от копието на каталога (до 1 ден назад)." : ""),
      });
    } catch (e) {
      toast.error("Проверката не успя", { description: (e as Error).message });
    } finally {
      setChecking(false);
    }
  }, [state, checking, patchRow]);

  const getRow = React.useCallback(
    (id: string) => state?.rows.find((r) => r.id === id),
    [state],
  );

  /* --- edit the description by hand --- */
  // The description is always editable: you can write it from scratch, or let AI
  // draft one and tweak it. A manual edit on a still-"pending" row promotes it to
  // "review" once there's text (same status the AI path sets), and back to
  // "pending" if cleared, so the badge reflects "ready to create". Other states
  // (describing / creating / error) are left untouched.
  const editDescription = React.useCallback(
    (id: string, v: string) => {
      const row = getRow(id);
      const patch: Partial<ReviewRow> = { description: v };
      if (row?.status === "pending" && v.trim()) patch.status = "review";
      else if (row?.status === "review" && !v.trim()) patch.status = "pending";
      patchRow(id, patch);
    },
    [getRow, patchRow],
  );

  // The subheading is a companion field — editing it never changes the row
  // status (only description text drives pending ↔ review).
  const editSubheading = React.useCallback(
    (id: string, v: string) => patchRow(id, { subheading: v }),
    [patchRow],
  );

  /* --- approve (generate description) --- */
  const startApprove = React.useCallback(
    async (id: string) => {
      const row = getRow(id);
      if (!row) return;
      patchRow(id, { status: "describing", error: undefined });
      try {
        const res = await fetch("/api/catalog/approve-product", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "describe",
            product: { name: row.name, sku: row.sku, category: row.category, specs: row.specs ?? null },
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          description?: string;
          subheading?: string | null;
          seoDescription?: string | null;
          error?: string;
        };
        if (!res.ok || !data.description) throw new Error(data.error || `HTTP ${res.status}`);
        patchRow(id, {
          status: "review",
          description: data.description,
          // Regenerating overwrites a hand-typed subheading too — the pair is
          // written together, and the field stays editable afterwards.
          subheading: data.subheading ?? "",
          // undefined keeps the old behaviour (truncate the body copy) for the
          // rare answer with no SEO marker line.
          seoDescription: data.seoDescription ?? undefined,
        });
      } catch (e) {
        patchRow(id, { status: "error", error: (e as Error).message });
      }
    },
    [getRow, patchRow],
  );

  /* --- generate images progressively: fast slides (clean + brand) first, then
         the slow AI scene against the SAME source, so finished slides render
         while the scene is still going. --- */
  const startImages = React.useCallback(
    async (id: string, manualSource?: string) => {
      const row = getRow(id);
      if (!row) return;
      const product = { name: row.name, sku: row.sku, category: row.category };
      const productId = row.productId ?? null;
      // A pasted source URL skips the DuckDuckGo auto-search (which is blocked
      // from datacenter IPs, so it never finds anything on Vercel) and feeds the
      // photo straight to the pipeline. Locally the auto-search works, so the
      // box is optional there.
      const manualRef = manualSource?.trim() || undefined;
      patchRow(id, {
        imageStatus: "generating",
        imageError: undefined,
        imageSlots: {},
        imageUrls: undefined,
        brandSlideSource: undefined,
        brandSlideLabel: undefined,
      });

      type GenResp = {
        ok?: boolean;
        slides?: Partial<Record<"clean" | "scene" | "brand", string>>;
        warnings?: string[];
        sourceImage?: string;
        refUsed?: string;
        brandSource?: ReviewRow["brandSlideSource"];
        brandLabel?: string;
        error?: string;
        /** Async scene fields (mode "scene-submit" / "scene-poll"). */
        taskId?: string;
        status?: "pending" | "ready";
        url?: string;
      };
      const call = async (payload: Record<string, unknown>): Promise<GenResp> => {
        const res = await fetch("/api/catalog/generate-images", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = (await res.json().catch(() => ({}))) as GenResp;
        if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
      };

      try {
        // Call A — fast slides; returns the shared source ref. A pasted URL is
        // passed as sourceRef so the pipeline uses it instead of searching.
        const a = await call({
          product,
          productId,
          slides: ["clean", "brand"],
          ...(manualRef ? { sourceRef: manualRef } : {}),
        });
        patchSlots(id, a.slides ?? {});
        patchRow(id, {
          imageSource: a.sourceImage,
          ...(a.slides?.brand ? { brandSlideSource: a.brandSource, brandSlideLabel: a.brandLabel } : {}),
        });

        // Scene — async kie.ai render (submit, then poll every ~5s, 8 min ceiling)
        // against the SAME source A found, so the bottle stays consistent. No
        // single request is held open, so a slow kie queue can't time it out.
        // The studio + brand tiles are already in and viewable meanwhile.
        try {
          const b = await generateSceneAsync(product, productId, a.refUsed ?? manualRef);
          patchSlots(id, { scene: b.url });
          const warn = a.warnings ?? [];
          patchRow(id, { imageStatus: "ready", imageError: warn.length ? warn.join(" · ") : undefined });
        } catch (e) {
          // Fast slides are in; only the scene failed — keep them, flag the scene.
          const msg = (e as Error).message;
          patchRow(id, { imageStatus: "ready", imageError: msg.startsWith("Сцената") ? msg : `сцена: ${msg}` });
        }
      } catch (e) {
        patchRow(id, { imageStatus: "error", imageError: (e as Error).message });
      }
    },
    [getRow, patchRow, patchSlots],
  );

  /* --- generate (or regenerate) ONE slide on its own --- */
  // Drives the per-slot buttons in the image panel: fill in just the Сцена, or
  // redo a single slide, WITHOUT touching the others. Unlike startImages this
  // never flips the whole panel to "generating" (the panel tracks which one slot
  // is busy), so finished tiles stay put while one regenerates. A slide that
  // needs a bottle photo — above all the scene — takes a source in priority
  // order: a pasted URL, then a ref an earlier run found, then the clean studio
  // slide itself (already a perfectly isolated bottle), so it renders in the
  // cloud where the auto image-search is blocked.
  const startSlide = React.useCallback(
    async (id: string, slide: SlotKey, manualSource?: string) => {
      const row = getRow(id);
      if (!row) return;
      const product = { name: row.name, sku: row.sku, category: row.category };
      const sourceRef =
        manualSource?.trim() ||
        row.imageSource ||
        (slide === "scene" ? row.imageSlots?.clean : undefined) ||
        undefined;
      try {
        if (slide === "scene") {
          // Async kie.ai scene (submit + poll). The panel keeps spinning only
          // this tile (busySlot) while it polls.
          const s = await generateSceneAsync(product, row.productId ?? null, sourceRef);
          patchSlots(id, { scene: s.url });
          // Same row update as the synchronous slide path below.
          patchRow(id, {
            imageStatus: "ready",
            imageError: undefined,
            ...(s.sourceImage ? { imageSource: s.sourceImage } : {}),
          });
          return;
        }
        const res = await fetch("/api/catalog/generate-images", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            product,
            productId: row.productId ?? null,
            slides: [slide],
            ...(sourceRef ? { sourceRef } : {}),
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          slides?: Partial<Record<SlotKey, string>>;
          sourceImage?: string;
          warnings?: string[];
          brandSource?: ReviewRow["brandSlideSource"];
          brandLabel?: string;
          error?: string;
        };
        if (!res.ok || !data.ok || !data.slides?.[slide]) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        patchSlots(id, data.slides);
        patchRow(id, {
          imageStatus: "ready",
          imageError: data.warnings?.length ? data.warnings.join(" · ") : undefined,
          ...(data.sourceImage ? { imageSource: data.sourceImage } : {}),
          ...(slide === "brand"
            ? { brandSlideSource: data.brandSource, brandSlideLabel: data.brandLabel }
            : {}),
        });
      } catch (e) {
        // Surface on the row (the panel clears its own per-slot spinner). Flip to
        // "error" unless the panel is already "ready" (which keeps its status and
        // shows the inline warning), so the message is visible on an idle row too.
        patchRow(
          id,
          row.imageStatus === "ready"
            ? { imageError: (e as Error).message }
            : { imageStatus: "error", imageError: (e as Error).message },
        );
        throw e;
      }
    },
    [getRow, patchRow, patchSlots],
  );

  /* --- upload the operator's own source photo, persist it as the row's source --- */
  const uploadSource = React.useCallback(
    async (id: string, file: File): Promise<string> => {
      const row = getRow(id);
      if (!row) throw new Error("Няма такъв ред.");
      const fd = new FormData();
      fd.append("file", file);
      fd.append("name", row.name);
      if (row.sku) fd.append("sku", row.sku);
      if (row.productId != null) fd.append("productId", String(row.productId));
      try {
        const res = await fetch("/api/catalog/upload-source", { method: "POST", body: fd });
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string; error?: string };
        if (!res.ok || !data.ok || !data.url) throw new Error(data.error || `HTTP ${res.status}`);
        patchRow(id, { imageSource: data.url });
        return data.url;
      } catch (e) {
        // Surface the failure on the row the way startSlide/startImages do, then
        // rethrow so onPickFile stops. A "ready" panel keeps its status (the
        // inline warning at the bottom shows the message); otherwise flip to
        // "error" so the banner is visible even before any image exists.
        patchRow(
          id,
          row.imageStatus === "ready"
            ? { imageError: (e as Error).message }
            : { imageStatus: "error", imageError: (e as Error).message },
        );
        throw e;
      }
    },
    [getRow, patchRow],
  );

  /* --- upload the brand's real logo (once per brand), redraw this row's Марка --- */
  // The server stores the logo under the brand (brand-logos/<slug>.png), where
  // every later brand slide of that brand finds it, and returns this product's
  // recomposed Марка slide so the operator sees it straight away.
  const uploadBrandLogo = React.useCallback(
    async (id: string, file: File): Promise<void> => {
      const row = getRow(id);
      if (!row) throw new Error("Няма такъв ред.");
      const fd = new FormData();
      fd.append("file", file);
      fd.append("name", row.name);
      if (row.sku) fd.append("sku", row.sku);
      if (row.productId != null) fd.append("productId", String(row.productId));
      try {
        const res = await fetch("/api/catalog/upload-brand-logo", { method: "POST", body: fd });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          brand?: string;
          slideUrl?: string;
          error?: string;
        };
        if (!res.ok || !data.ok || !data.slideUrl) throw new Error(data.error || `HTTP ${res.status}`);
        patchSlots(id, { brand: data.slideUrl });
        patchRow(id, {
          brandSlideSource: "uploaded",
          brandSlideLabel: data.brand,
          ...(row.imageStatus === "generating" ? {} : { imageStatus: "ready" as const, imageError: undefined }),
        });
      } catch (e) {
        // Same surfacing as uploadSource: keep a "ready" panel, show the warning.
        patchRow(
          id,
          row.imageStatus === "ready"
            ? { imageError: (e as Error).message }
            : { imageStatus: "error", imageError: (e as Error).message },
        );
        throw e;
      }
    },
    [getRow, patchRow, patchSlots],
  );

  /* --- confirm (create product + variant) --- */
  const confirmCreate = React.useCallback(
    async (id: string) => {
      const row = getRow(id);
      if (!row) return;
      // Where to go once this one lands: the next row still awaiting review.
      // Captured before the patch, while this row is still in the queue.
      const queue = state?.rows.filter((r) => r.status !== "created" && !r.hidden) ?? [];
      const nextId = queue[queue.findIndex((r) => r.id === id) + 1]?.id ?? null;
      patchRow(id, { status: "creating", error: undefined });
      // Generated slides to attach as product photos: clean (→ main), brand,
      // scene — same order as IMAGE_SLOTS, which is what the operator sees.
      // Fall back to the legacy flat urls array for older rows.
      const slots = row.imageSlots ?? {};
      let images = [slots.clean, slots.brand, slots.scene].filter(
        (u): u is string => typeof u === "string" && u.length > 0,
      );
      if (images.length === 0 && Array.isArray(row.imageUrls)) {
        images = row.imageUrls.filter((u): u is string => typeof u === "string" && u.length > 0);
      }
      // Already in the shop (matched by Код)? Update it in place instead of
      // creating a duplicate. The server matches the code fresh, refuses an
      // ambiguous (reused) code, and patches price + stock + reviewed text only —
      // photos and links on the existing product are left alone.
      const isUpdate = row.live != null;
      try {
        const res = await fetch("/api/catalog/approve-product", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: isUpdate ? "update" : "create",
            product: {
              name: row.name,
              sku: row.sku,
              categoryId: row.categoryId,
              category: row.category,
              price: row.price,
              quantity: row.quantity ?? null,
              // Tracking is ON unless she ticked „Продавай и без наличност".
              sellWithoutStock: row.sellWithoutStock === true,
              description: row.description,
              subheading: row.subheading || null,
              // Omitted when the operator never overrode it — the server then
              // derives the ≤160 meta from the description, same as before.
              seoDescription: row.seoDescription || null,
              images,
              // Exactly the same-brand products she ticked in the panel, plus
              // the vendor that group belongs to. Sent verbatim so the shop gets
              // the set she approved, not one the server re-derived.
              linkedIds: row.linkedIds ?? null,
              vendorId: row.vendorId ?? null,
              brand: row.brand ?? null,
              categoryName: categories.find((c) => c.id === row.categoryId)?.name ?? null,
              // Fact line (region, vintage, volume…) feeds the search-tag rules.
              specs: row.specs ?? null,
            },
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          productId?: number;
          warn?: string;
          error?: string;
          code?: string;
          linked?: number;
          updated?: boolean;
        };
        // The shop said the code isn't actually there — fall back to a create so
        // the product still lands rather than erroring on a stale match.
        if (res.status === 409 && data.code === "NOT_IN_SHOP") {
          patchRow(id, { live: null });
          throw new Error("Кодът вече не е в магазина — натисни пак, за да го създадеш.");
        }
        if (!res.ok || !data.productId) throw new Error(data.error || `HTTP ${res.status}`);
        patchRow(id, {
          status: "created",
          productId: data.productId,
          updated: data.updated ?? false,
          warn: data.warn,
          linked: data.linked ?? 0,
          error: undefined,
        });
        setDupConfirmId((cur) => (cur === id ? null : cur));
        // Straight on to the next unreviewed row; drawer closes when none left.
        setOpenId(nextId);
      } catch (e) {
        patchRow(id, { status: "error", error: (e as Error).message });
      }
    },
    [getRow, patchRow, state, categories],
  );

  /* --- create, with a gentle guard on likely-duplicate rows --- */
  // First click on a row that looks like it already exists asks for confirmation
  // (sets dupConfirmId); the confirm button then creates. Rows with no likely
  // match create straight away. Never hard-blocks.
  const requestCreate = React.useCallback(
    (id: string) => {
      const row = getRow(id);
      // The „create anyway?" guard is about the NAME-based duplicate flag on a
      // NEW product (sure, possible, or marked by hand). A row already in the
      // shop (matched by Код) is an update, not a create, so it goes straight through.
      if (row && row.live == null && dedupState(row) !== "none" && dupConfirmId !== id) {
        setDupConfirmId(id);
        return;
      }
      setDupConfirmId(null);
      confirmCreate(id);
    },
    [getRow, dupConfirmId, confirmCreate],
  );

  const newFile = () => {
    // A saved batch goes back to Frina's list; the working copy clears the store.
    if (isBatch) {
      router.push("/catalog/queue");
      return;
    }
    clearReview();
    router.push("/catalog");
  };

  /* --- render guards --- */
  if (state === undefined) {
    return (
      <div className="flex items-center justify-center gap-2 py-20 text-sm text-cream-muted">
        <Icons.loader className="size-4 animate-spin text-brass" /> Зареждане…
      </div>
    );
  }

  if (!state || state.rows.length === 0) {
    return (
      <div className="rounded-xl border border-line card-varnish px-6 py-16 text-center">
        <Icons.sheet className="mx-auto size-8 text-cream-faint" />
        <p className="mt-4 text-sm text-cream-muted">
          {state ? "Всички редове са обработени." : "Няма продукти за преглед."}
        </p>
        <Button variant="secondary" size="sm" className="mt-5" onClick={newFile}>
          {isBatch ? (
            <>
              <Icons.chevronLeft /> Към списъка
            </>
          ) : (
            <>
              <Icons.upload /> Към качването
            </>
          )}
        </Button>
      </div>
    );
  }

  // Hidden rows („Премахни") stay in the state but leave every count, group and
  // the drawer queue; they're listed only in the „Скрити" view.
  const activeRows = state.rows.filter((r) => !r.hidden);
  const hiddenRows = state.rows.filter((r) => r.hidden);
  const hiddenView = showHidden && hiddenRows.length > 0;
  const total = activeRows.length;
  const created = activeRows.filter((r) => r.status === "created").length;
  const errored = activeRows.filter((r) => r.status === "error").length;
  const remaining = total - created;
  const possibleDup = activeRows.filter(
    (r) => r.live == null && r.status !== "created" && dedupState(r) === "possible",
  ).length;
  const flaggedCount = activeRows.filter((r) => flaggedImages(r).length).length;
  // A flag filter with nothing flagged is meaningless — fall back to showing all.
  const showFlaggedOnly = flaggedOnly && flaggedCount > 0;

  // The drawer walks the still-unreviewed rows, so „3 от 12“ counts work left
  // rather than sheet position, and ‹ › skip everything already created.
  const queue = activeRows.filter((r) => r.status !== "created");
  const openRow = state.rows.find((r) => r.id === openId) ?? null;
  const qIndex = openRow ? queue.findIndex((r) => r.id === openRow.id) : -1;

  // Search narrows every view (name, Код, or the shop product it resembles).
  const q = query.trim().toLowerCase();
  const matchesQuery = (r: ReviewRow) =>
    !q ||
    r.name.toLowerCase().includes(q) ||
    (r.sku ?? "").toLowerCase().includes(q) ||
    (r.duplicate?.name ?? "").toLowerCase().includes(q);
  // Keep each row's sheet position for the „#" column.
  const indexed = state.rows.map((row, i) => ({ row, i }));
  const activeIndexed = indexed.filter(({ row }) => !row.hidden && matchesQuery(row));

  // Group the rows into piles (layout „Б"). The live check only runs when a Код
  // matched the shop, so a file with no matches lands everything in „new" — a
  // single pile — and we skip the headers to keep that common case clean.
  const inShop = activeRows.filter((r) => r.live != null).length;
  const changed = activeRows.filter((r) => rowGroup(r) === "changed").length;
  const grouped = GROUP_ORDER.map((group) => ({
    group,
    items: activeIndexed.filter(({ row }) => rowGroup(row) === group),
  })).filter((g) => g.items.length > 0);
  const hasGroups = grouped.length > 1;
  // The active filter only means something while there's more than one group.
  // If the group the operator picked empties out (last row created), fall back
  // to „all" so the ledger never renders blank under an orphaned tab.
  const activeFilter =
    hasGroups && groupFilter !== "all" && grouped.some((g) => g.group === groupFilter)
      ? groupFilter
      : "all";
  const visibleGroups =
    activeFilter === "all" ? grouped : grouped.filter((g) => g.group === activeFilter);
  // Headers label each pile when several are shown at once; with a single group
  // on screen (filtered, or only one pile exists) the tab already names it.
  const showHeaders = activeFilter === "all" && hasGroups && !hiddenView;
  type LedgerItem =
    | { kind: "header"; group: RowGroup; count: number }
    | { kind: "row"; row: ReviewRow; i: number };
  const ledger: LedgerItem[] = hiddenView
    ? indexed
        .filter(({ row }) => row.hidden && matchesQuery(row))
        .map(({ row, i }) => ({ kind: "row" as const, row, i }))
    : showFlaggedOnly
      ? // Flagged-only view cuts across the groups — a flat list of just the
        // problems, so they can be worked in one pass regardless of pile.
        activeIndexed
          .filter(({ row }) => flaggedImages(row).length)
          .map(({ row, i }) => ({ kind: "row" as const, row, i }))
      : hasGroups
        ? visibleGroups.flatMap((g) => [
            ...(showHeaders
              ? [{ kind: "header" as const, group: g.group, count: g.items.length }]
              : []),
            ...g.items.map(({ row, i }) => ({ kind: "row" as const, row, i })),
          ])
        : activeIndexed.map(({ row, i }) => ({ kind: "row" as const, row, i }));

  // Bulk selection works on what's on screen: rows not created and not busy.
  const ledgerRows = ledger.flatMap((it) => (it.kind === "row" ? [it.row] : []));
  const isSelectable = (r: ReviewRow) =>
    r.status !== "created" && r.status !== "describing" && r.status !== "creating";
  const selectableIds = ledgerRows.filter(isSelectable).map((r) => r.id);
  const selectedIds = selectableIds.filter((id) => selected.has(id));
  const allSelected = selectableIds.length > 0 && selectedIds.length === selectableIds.length;
  const headerState: "checked" | "mixed" | "empty" = allSelected
    ? "checked"
    : selectedIds.length
      ? "mixed"
      : "empty";
  const toggleRow = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(selectableIds));
  // Changing the view drops the selection, so a bulk action never reaches rows
  // that are no longer on screen.
  const changeView = (fn: () => void) => {
    setSelected(new Set());
    fn();
  };

  return (
    <div className="space-y-5">
      {/* Summary strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line card-varnish px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Stat label="Общо" value={total} />
          <Stat label="Одобрени" value={created} tone="success" />
          <Stat label="Остават" value={remaining} tone={remaining ? "brass" : "muted"} />
          {errored ? <Stat label="Грешки" value={errored} tone="danger" /> : null}
          {inShop ? <Stat label="Вече в магазина" value={inShop} tone="brass" /> : null}
          {changed ? <Stat label="С промяна" value={changed} tone="warning" /> : null}
          {possibleDup ? <Stat label="Възм. дубликати" value={possibleDup} tone="warning" /> : null}
          {flaggedCount ? (
            <button
              type="button"
              onClick={() => changeView(() => setFlaggedOnly((v) => !v))}
              aria-pressed={showFlaggedOnly}
              title={showFlaggedOnly ? "Покажи всички" : "Покажи само с проблем"}
              className={cn(
                "flex items-center gap-1.5 rounded-lg border px-2.5 py-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
                showFlaggedOnly
                  ? "border-warning/50 bg-warning/10"
                  : "border-transparent hover:bg-warning/10",
              )}
            >
              <Icons.flag className="size-4 text-warning" />
              <span className="display text-xl font-medium tabular-nums leading-none text-warning">
                {flaggedCount}
              </span>
              <span className="text-[11px] uppercase tracking-[0.12em] text-warning">
                {showFlaggedOnly ? "само проблеми" : "проблеми"}
              </span>
            </button>
          ) : null}
          <span className="hidden text-[12px] text-cream-faint sm:inline">· {state.fileName}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="hidden h-1.5 w-40 overflow-hidden rounded-full bg-surface-2 md:block">
            <div
              className="h-full rounded-full bg-success transition-all duration-500"
              style={{ width: `${total ? Math.round((created / total) * 100) : 0}%` }}
            />
          </div>
          {/* Re-run the duplicate check against the shop as it is now. Read-only:
              it reads the shop and only updates the flags on these rows. */}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void recheckDuplicates()}
            disabled={checking || remaining === 0}
            title="Сравнява редовете с магазина отново (само чете, нищо не променя в магазина)"
          >
            {checking ? <Icons.loader className="size-3.5 animate-spin" /> : <Icons.search />}
            {checking ? "Проверявам…" : "Провери за дубликати"}
          </Button>
          {isBatch ? (
            <Button variant="secondary" size="sm" onClick={newFile}>
              <Icons.chevronLeft /> Към списъка
            </Button>
          ) : (
            <>
              <Button variant="primary" size="sm" onClick={() => setSaveOpen(true)}>
                <Icons.inbox /> Запази за Фрина
              </Button>
              <Button variant="secondary" size="sm" onClick={newFile}>
                <Icons.upload /> Качи нов файл
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Group filter + search — jump straight to a pile instead of scrolling,
          or find rows by name/Код. Sticky so it stays reachable down a long
          sheet. „Скрити" opens the rows removed from the list. */}
      <div className="-mx-1 rounded-xl border border-line card-varnish px-2 py-2 sm:sticky sm:top-2 sm:z-20">
        <div className="flex flex-wrap items-center gap-1.5">
          {hasGroups && !hiddenView ? (
            // Phone: one scrollable row of tabs instead of a tall wrapped block.
            <div
              role="tablist"
              aria-label="Филтър по група"
              className="flex w-full min-w-0 gap-1.5 overflow-x-auto pb-0.5 sm:w-auto sm:flex-wrap sm:overflow-visible sm:pb-0 [&>button]:shrink-0"
            >
              <GroupTab
                label="Всички"
                count={activeIndexed.length}
                active={activeFilter === "all"}
                onClick={() => changeView(() => setGroupFilter("all"))}
              />
              {grouped.map((g) => (
                <GroupTab
                  key={g.group}
                  label={GROUP_META[g.group].title}
                  count={g.items.length}
                  dot={GROUP_META[g.group].dot}
                  active={activeFilter === g.group}
                  onClick={() => changeView(() => setGroupFilter(g.group))}
                />
              ))}
            </div>
          ) : null}
          {hiddenView ? (
            <span className="inline-flex min-h-11 items-center gap-1.5 px-2 text-[13px] font-semibold text-cream">
              <Icons.eyeOff className="size-4 text-cream-faint" /> Скрити редове
              <span className="tabular-nums text-[12px] font-normal text-cream-faint">· {hiddenRows.length}</span>
            </span>
          ) : null}
          <div className="grow" />
          {hiddenRows.length ? (
            <button
              type="button"
              aria-pressed={hiddenView}
              onClick={() => changeView(() => setShowHidden((v) => !v))}
              className={cn(
                "inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-[12.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
                hiddenView
                  ? "border-brass/50 bg-brass/10 font-semibold text-cream"
                  : "border-line bg-surface text-cream-muted hover:border-cream-faint hover:bg-surface-2 hover:text-cream",
              )}
            >
              {hiddenView ? (
                <>
                  <Icons.chevronLeft className="size-3.5" /> Обратно към списъка
                </>
              ) : (
                <>
                  <Icons.eyeOff className="size-3.5" /> Скрити
                  <span className="tabular-nums text-[11px] text-cream-faint">{hiddenRows.length}</span>
                </>
              )}
            </button>
          ) : null}
          <div className="relative w-full sm:w-64">
            <Icons.search
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cream-faint"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => changeView(() => setQuery(e.target.value))}
              aria-label="Търси по име или Код"
              placeholder="Търси по име или Код…"
              className="h-11 w-full rounded-[9px] border border-line bg-surface-2 pl-9 pr-3 text-base text-cream placeholder:text-cream-faint focus:border-brass focus:outline-none sm:text-[13px]"
            />
          </div>
        </div>
      </div>

      {ledger.length === 0 ? (
        <div className="rounded-xl border border-line card-varnish px-6 py-10 text-center text-sm text-cream-muted">
          {q ? `Няма редове за „${query.trim()}“.` : "Няма редове в този изглед."}
        </div>
      ) : null}

      {/* The ledger — a dense table for tablet/desktop. Hidden on phones, where
          the same rows render as a card stack below (a 7-column table is
          unreadable at 390px). */}
      <div className={cn("hidden overflow-hidden rounded-xl border border-line card-varnish sm:block", !ledger.length && "sm:hidden")}>
        <Table>
          <THead className="bg-surface/95 backdrop-blur">
            <Tr className="hover:bg-transparent">
              <Th className="w-11 px-3.5">
                <CheckBox
                  state={headerState}
                  onChange={toggleAll}
                  disabled={!selectableIds.length}
                  label="Избери всички в списъка"
                />
              </Th>
              <Th className="hidden w-10 text-center text-cream-faint sm:table-cell">#</Th>
              <Th className="min-w-0 break-words md:min-w-[16rem]">Наименование</Th>
              <Th className="w-28 hidden sm:table-cell">Код</Th>
              <Th className="w-56 hidden md:table-cell">Категория</Th>
              <Th className="w-20 text-right md:w-28">Цена</Th>
              <Th className="text-center md:w-32">Статус</Th>
              <Th className="text-right md:w-40">Действие</Th>
            </Tr>
          </THead>
          <TBody>
            {ledger.map((item) => {
              if (item.kind === "header") {
                return (
                  <SectionHeaderRow
                    key={`h-${item.group}`}
                    group={item.group}
                    count={item.count}
                    colSpan={8}
                  />
                );
              }
              const { row, i } = item;
              const done = row.status === "created";
              const busy = row.status === "describing" || row.status === "creating";
              const editable = !done && !busy && !row.hidden;
              const isSelected = selected.has(row.id);
              return (
                <React.Fragment key={row.id}>
                  <Tr
                    className={cn(
                      done && "bg-success/5",
                      row.status === "error" && "bg-danger/5",
                      isSelected && "bg-brass/8 hover:bg-brass/12",
                    )}
                  >
                    <Td className="px-3.5">
                      {isSelectable(row) ? (
                        <CheckBox
                          state={isSelected ? "checked" : "empty"}
                          onChange={() => toggleRow(row.id)}
                          label={`Избери ${row.name}`}
                        />
                      ) : null}
                    </Td>
                    <Td className="hidden text-center tabular-nums text-cream-faint sm:table-cell">{i + 1}</Td>

                    {/* Name */}
                    <Td>
                      {done ? (
                        <span className="block px-2 py-1.5 text-[13px] font-medium text-cream line-clamp-1">{row.name}</span>
                      ) : (
                        <div className="space-y-1">
                          <CellInput value={row.name} disabled={!editable} onChange={(v) => patchRow(row.id, { name: v })} />
                          <RowSignals row={row} />
                        </div>
                      )}
                    </Td>

                    {/* SKU */}
                    <Td className="hidden sm:table-cell">
                      {done ? (
                        <span className="block px-2 py-1.5 text-[13px] mono-num text-cream-muted">{row.sku ?? "—"}</span>
                      ) : (
                        <CellInput value={row.sku ?? ""} placeholder="—" disabled={!editable} onChange={(v) => patchRow(row.id, { sku: v || null })} />
                      )}
                    </Td>

                    {/* Category */}
                    <Td className="hidden md:table-cell">
                      <div title={row.category ?? undefined}>
                        <CategorySelect
                          categories={categories}
                          value={row.categoryId}
                          disabled={!editable}
                          onChange={(id) => patchRow(row.id, { categoryId: id })}
                        />
                      </div>
                    </Td>

                    {/* Price */}
                    <Td className="text-right">
                      {done ? (
                        <span className="block px-2 py-1.5 text-[13px] mono-num text-cream">{eur(row.price)}</span>
                      ) : (
                        <CellInput
                          type="number"
                          align="right"
                          placeholder="—"
                          disabled={!editable}
                          value={row.price == null ? "" : String(row.price)}
                          onChange={(v) => patchRow(row.id, { price: v === "" ? null : Number(v) })}
                        />
                      )}
                    </Td>

                    {/* Status */}
                    <Td className="text-center">
                      <StatusBadge status={row.status} />
                    </Td>

                    {/* Action */}
                    <Td className="text-right">
                      <RowAction
                        row={row}
                        open={openId === row.id}
                        onOpen={() => setOpenId(row.id)}
                        onHide={() => hideRows([row.id])}
                        onRestore={() => restoreRows([row.id])}
                      />
                    </Td>
                  </Tr>

                  {done && row.warn ? (
                    <Tr className="hover:bg-transparent">
                      <Td colSpan={8} className="bg-warning/5 py-2">
                        <p className="flex items-start gap-1.5 px-2 text-[12px] text-warning">
                          <Icons.alert className="mt-px size-3.5 shrink-0" /> {row.warn}
                        </p>
                      </Td>
                    </Tr>
                  ) : null}

                  {done && (row.linked ?? 0) > 0 ? (
                    <Tr className="hover:bg-transparent">
                      <Td colSpan={8} className="bg-success/5 py-2">
                        <p className="flex items-start gap-1.5 px-2 text-[12px] text-success">
                          <Icons.link className="mt-px size-3.5 shrink-0" /> Свързани {row.linked}{" "}
                          {row.linked === 1 ? "продукт" : "продукта"}
                          {row.linkedBrand ? ` от ${row.linkedBrand}` : ""}
                        </p>
                      </Td>
                    </Tr>
                  ) : null}
                </React.Fragment>
              );
            })}
          </TBody>
        </Table>
      </div>

      {/* Mobile ledger — the same `ledger` array (headers + rows) as a card
          stack, so nothing is squeezed by table columns. Only below `sm`. */}
      <div className="space-y-2.5 sm:hidden">
        {selectableIds.length ? (
          <div className="flex min-h-11 items-center gap-3 px-1">
            <CheckBox state={headerState} onChange={toggleAll} label="Избери всички в списъка" />
            <span className="text-[12.5px] text-cream-muted">Избери всички ({selectableIds.length})</span>
          </div>
        ) : null}
        {ledger.map((item) => {
          if (item.kind === "header") {
            const m = GROUP_META[item.group];
            return (
              <div key={`mh-${item.group}`} className="flex items-center gap-2 px-1 pt-2">
                <span className={cn("size-2 shrink-0 rounded-full", m.dot)} />
                <span className="text-[12.5px] font-semibold text-cream">{m.title}</span>
                <span className="tabular-nums text-[11px] text-cream-faint">· {item.count}</span>
              </div>
            );
          }
          const { row } = item;
          const done = row.status === "created";
          const isSelected = selected.has(row.id);
          return (
            <div
              key={row.id}
              className={cn(
                "rounded-xl border border-line card-varnish p-3",
                done && "bg-success/5",
                row.status === "error" && "border-danger/40 bg-danger/5",
                isSelected && "border-brass/50 bg-brass/8",
              )}
            >
              <div className="flex items-start justify-between gap-2">
                {isSelectable(row) ? (
                  <span className="mt-0.5">
                    <CheckBox
                      state={isSelected ? "checked" : "empty"}
                      onChange={() => toggleRow(row.id)}
                      label={`Избери ${row.name}`}
                    />
                  </span>
                ) : null}
                {/* Read-only, wrapping — long names must be fully visible. The
                    name stays editable in the drawer's „Заглавие" field. */}
                <span className="min-w-0 flex-1 text-[14px] font-medium leading-snug text-cream">
                  {row.name || "Без име"}
                </span>
                <StatusBadge status={row.status} />
              </div>

              {!done ? (
                <div className="mt-1 space-y-1">
                  <RowSignals row={row} />
                </div>
              ) : null}

              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 pl-0.5 text-[12px]">
                <span className="mono-num font-medium text-cream">
                  {row.price != null ? eur(row.price) : "—"}
                </span>
                {row.sku ? <span className="mono-num text-cream-faint">Код {row.sku}</span> : null}
                {row.category ? (
                  <span className="min-w-0 truncate text-cream-muted">{row.category}</span>
                ) : null}
              </div>

              {done && row.warn ? (
                <p className="mt-2 flex items-start gap-1.5 text-[12px] text-warning">
                  <Icons.alert className="mt-px size-3.5 shrink-0" /> {row.warn}
                </p>
              ) : null}
              {done && (row.linked ?? 0) > 0 ? (
                <p className="mt-2 flex items-start gap-1.5 text-[12px] text-success">
                  <Icons.link className="mt-px size-3.5 shrink-0" /> Свързани {row.linked}{" "}
                  {row.linked === 1 ? "продукт" : "продукта"}
                  {row.linkedBrand ? ` от ${row.linkedBrand}` : ""}
                </p>
              ) : null}

              <div className="mt-3">
                <RowAction
                  row={row}
                  fullWidth
                  open={openId === row.id}
                  onOpen={() => setOpenId(row.id)}
                  onHide={() => hideRows([row.id])}
                  onRestore={() => restoreRows([row.id])}
                />
              </div>
            </div>
          );
        })}
      </div>

      {selectedIds.length ? (
        <ReviewSelectionBar
          count={selectedIds.length}
          hiddenView={hiddenView}
          allSelected={allSelected}
          selectableTotal={selectableIds.length}
          onSelectAll={() => setSelected(new Set(selectableIds))}
          onMarkDuplicate={() => markRows(selectedIds, "duplicate")}
          onMarkNew={() => markRows(selectedIds, "not-duplicate")}
          onHide={() => hideRows(selectedIds)}
          onRestore={() => {
            restoreRows(selectedIds);
            setSelected(new Set());
            toast(
              selectedIds.length === 1 ? "Редът е върнат в списъка" : `${selectedIds.length} реда са върнати в списъка`,
            );
          }}
          onClear={() => setSelected(new Set())}
        />
      ) : null}

      <p className="text-[11px] text-cream-faint">
        Продуктите се създават като <strong className="text-cream-muted">чернови</strong> (скрити в магазина). Валентин
        добавя снимки и публикува от CloudCart. Редактирай тук, преди да одобриш. Нищо не се изпраща, докато не натиснеш
        „Потвърди и създай“.
      </p>

      {/* Focus mode: the panel sits over the ledger instead of inside a table
          row, so nothing is squeezed by the column widths. */}
      <ReviewDialog open={!!openRow} onClose={() => setOpenId(null)} fullScreenOnMobile>
        {openRow ? (
          <ProductPanel
            key={openRow.id}
            row={openRow}
            categories={categories}
            position={qIndex + 1}
            queueTotal={queue.length}
            onPrev={qIndex > 0 ? () => setOpenId(queue[qIndex - 1].id) : undefined}
            onNext={
              qIndex >= 0 && qIndex < queue.length - 1
                ? () => setOpenId(queue[qIndex + 1].id)
                : undefined
            }
            onPatch={(patch) => patchRow(openRow.id, patch)}
            onGenerate={() => startApprove(openRow.id)}
            onGenerateImages={(src?: string) => startImages(openRow.id, src)}
            onGenerateSlide={(slide, src) => startSlide(openRow.id, slide, src)}
            onUploadSource={(file) => uploadSource(openRow.id, file)}
            onUploadBrandLogo={(file) => uploadBrandLogo(openRow.id, file)}
            onChange={(v) => editDescription(openRow.id, v)}
            onSubheadingChange={(v) => editSubheading(openRow.id, v)}
            onConfirm={() => requestCreate(openRow.id)}
            awaitingDupConfirm={dupConfirmId === openRow.id}
            onCancelDupConfirm={() => setDupConfirmId(null)}
            onClose={() => setOpenId(null)}
            onSaveForFrina={
              isBatch ? undefined : () => { setOpenId(null); setSaveOpen(true); }
            }
          />
        ) : null}
      </ReviewDialog>

      {/* „Запази за Фрина" — persist this prepared batch to the server so Frina
          can open and approve it later from /catalog/queue. */}
      {saveOpen && state ? (
        <SaveForFrinaDialog state={state} onClose={() => setSaveOpen(false)} />
      ) : null}
    </div>
  );
}

/**
 * „Запази за Фрина" — writes the whole prepared review to the server as a batch.
 * Nothing is pushed to CloudCart; this is the hand-off so Frina can open the same
 * screen later and approve. The working sessionStorage copy is left intact, so
 * the operator can keep editing or push some rows directly afterwards.
 */
function SaveForFrinaDialog({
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

/* ---------------------------------------------------------------------------
   Sub-components
--------------------------------------------------------------------------- */
function Stat({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: number;
  tone?: "default" | "success" | "brass" | "danger" | "muted" | "warning";
}) {
  const color =
    tone === "success" ? "text-success" : tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : tone === "brass" ? "text-brass" : tone === "muted" ? "text-cream-faint" : "text-cream";
  return (
    <span className="flex items-baseline gap-1.5">
      <span className={cn("display text-xl font-medium tabular-nums", color)}>{value}</span>
      <span className="text-[11px] uppercase tracking-[0.12em] text-cream-faint">{label}</span>
    </span>
  );
}

/**
 * The review panel as a modal sheet. Native `<dialog>` on purpose: Esc-to-close,
 * focus trapping, the inert background and the top-layer scrim all come for
 * free. Body scroll-lock is the one thing it doesn't do, so that's here.
 */
function ReviewDialog({
  open,
  onClose,
  children,
  label = "Преглед на продукта",
  fullScreenOnMobile = false,
  className,
}: {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  /** Accessible name — the image lightbox reuses this dialog. */
  label?: string;
  /** Fill the whole phone screen (100dvh) instead of a centered card, so a tall
   *  panel's pinned footer never hides under the mobile browser bar. Centered
   *  card returns at `sm`+. The lightbox keeps its own centered chrome. */
  fullScreenOnMobile?: boolean;
  /** Override the panel chrome (the lightbox is transparent and narrower). */
  className?: string;
}) {
  const ref = React.useRef<HTMLDialogElement>(null);

  React.useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    else if (!open && d.open) d.close();
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      // A click that lands on the dialog element itself is a click on the
      // backdrop — anything inside targets a child.
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      aria-label={label}
      /* `ink` is the warm paper token, `cream` the near-black ink — the names
         are inherited from the old dark theme, so the scrim is cream/… here. */
      className={cn(
        "m-auto max-w-none bg-surface p-0 text-cream shadow-[0_30px_60px_-22px_rgba(43,33,18,0.35)]",
        "backdrop:bg-cream/40 backdrop:backdrop-blur-[2px]",
        fullScreenOnMobile
          ? "h-[100dvh] w-screen border-0 max-sm:max-h-none sm:h-[92vh] sm:w-[min(72rem,94vw)] sm:rounded-2xl sm:border sm:border-line"
          : "w-[min(72rem,94vw)] rounded-2xl border border-line",
        className,
      )}
    >
      {children}
    </dialog>
  );
}

/** Duplicate / price-drift / image-flag chips for a row. Shared by the desktop
 *  table cell and the mobile card so the two never drift apart. Renders nothing
 *  when a row has no signals. */
function RowSignals({ row }: { row: ReviewRow }) {
  const drift = rowDrift(row);
  const flags = flaggedImages(row);
  // A Код match is shown by its own group/drift chips; the duplicate chip is
  // about rows the shop has under another name or without a Код.
  const dedup = row.live != null ? "none" : dedupState(row);
  const dup = row.duplicate;
  const markedByHand = row.dedupMark === "duplicate";
  // New products only (an update keeps the live product's stock settings).
  const noQty = row.live == null && stockNotice(row) === "unknown";
  if (dedup === "none" && !drift && !flags.length && !noQty) return null;
  return (
    <>
      {noQty ? (
        <span
          className="ml-2 inline-flex items-center gap-1 rounded bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning"
          title="Няма количество във файла: продуктът ще излезе като изчерпан (0 бр.), докато не въведеш наличност."
        >
          <Icons.alert className="size-3 shrink-0" />
          Без количество
        </span>
      ) : null}
      {dedup !== "none" ? (
        <div>
          <span
            className={cn(
              "ml-2 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium",
              dedup === "duplicate" ? "bg-surface-3 text-cream-muted" : "bg-warning/15 text-warning",
            )}
            title={
              dup
                ? `${dedup === "duplicate" ? "В магазина" : "Прилича на"}: ${dup.name}` +
                  (dup.oldSince ? ` · ${oldProductLabel(dup.oldSince)}` : "") +
                  (dup.reasons?.length ? `\n${dup.reasons.join(", ")}` : "")
                : undefined
            }
          >
            {dedup === "duplicate" ? (
              <>
                <Icons.copy className="size-3 shrink-0" />
                {markedByHand ? "Маркиран като дубликат" : "Вече в магазина"}
              </>
            ) : (
              <>
                <Icons.alert className="size-3 shrink-0" /> Възможен дубликат
              </>
            )}
          </span>
          {dup ? (
            <span className="ml-2 mt-0.5 line-clamp-1 text-[10px] text-cream-faint">
              {dup.name}
            </span>
          ) : null}
        </div>
      ) : null}
      {drift ? (
        <div className="ml-2 flex flex-wrap items-center gap-1">
          {drift.price ? (
            <span
              className="inline-flex items-center gap-1 rounded bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning"
              title={`Във файла ${eur(drift.price.from)}, онлайн ${eur(drift.price.to)}`}
            >
              {drift.price.delta > 0 ? (
                <Icons.arrowUp className="size-3 shrink-0" />
              ) : (
                <Icons.arrowDown className="size-3 shrink-0" />
              )}
              Цена: файл {eur(drift.price.from)} → онлайн {eur(drift.price.to)}
            </span>
          ) : null}
          {drift.oos ? (
            <span className="inline-flex items-center gap-1 rounded bg-danger/15 px-1.5 py-0.5 text-[10px] font-medium text-danger">
              <Icons.alert className="size-3 shrink-0" />
              Онлайн: 0
              {row.quantity ? ` · по файла: ${row.quantity} бр.` : ""}
            </span>
          ) : null}
        </div>
      ) : null}
      {flags.length ? (
        <span
          className="ml-2 inline-flex max-w-[18rem] items-center gap-1 rounded bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning"
          title={flags.map((f) => `${SLOT_LABELS[f.slot]}: ${f.note}`).join("\n")}
        >
          <Icons.flag className="size-3 shrink-0" />
          <span className="truncate">
            {flags.length === 1
              ? `${SLOT_LABELS[flags[0].slot]}: ${flags[0].note}`
              : `${flags.length} проблема по снимките`}
          </span>
        </span>
      ) : null}
    </>
  );
}

function RowAction({
  row,
  open,
  fullWidth,
  onOpen,
  onHide,
  onRestore,
}: {
  row: ReviewRow;
  open: boolean;
  /** Stretch the primary button to fill its container (mobile card layout). */
  fullWidth?: boolean;
  onOpen: () => void;
  /** Hide the row from the list (a flag, never a delete; undo in the toast). */
  onHide: () => void;
  /** Bring a hidden row back. */
  onRestore: () => void;
}) {
  if (row.hidden) {
    return (
      <div className={cn("flex items-center gap-2", fullWidth ? "" : "justify-end")}>
        <Button
          variant="secondary"
          size="sm"
          onClick={onRestore}
          className={cn(fullWidth && "flex-1 justify-center")}
        >
          <Icons.undo className="size-3.5" /> Върни
        </Button>
      </div>
    );
  }

  if (row.status === "created") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 text-[12px] text-success">
        <Icons.check className="size-3.5" />
        <span className="mono-num">
          {row.updated ? "обновен" : ""} #{row.productId}
        </span>
      </span>
    );
  }

  const busy = row.status === "describing" || row.status === "creating";
  // „Създай" only for a genuinely new, untouched product. A row already in the
  // shop (matched by Код) must never say „Създай" — creating it would duplicate
  // an existing product — and one that already has a description or slides is
  // past creating, so both read „Прегледай". A glance down the list then shows
  // what's left to make vs what's already there.
  const started = row.live != null || rowHasContent(row) || dedupState(row) === "duplicate";
  const label =
    row.status === "error" ? "Поправи" : started ? "Прегледай" : "Създай";

  return (
    <div className={cn("flex items-center gap-2", fullWidth ? "" : "justify-end lg:gap-1")}>
      <Button
        variant={
          open
            ? "secondary"
            : row.status === "error"
              ? "outline"
              : started
                ? "secondary"
                : "primary"
        }
        size="sm"
        onClick={onOpen}
        className={cn(fullWidth && "flex-1 justify-center")}
      >
        {busy ? (
          <Icons.loader className="size-3.5 animate-spin" />
        ) : started ? (
          <Icons.edit className="size-3.5" />
        ) : (
          <Icons.sparkles className="size-3.5" />
        )}
        {label}
      </Button>
      {!busy ? (
        <button
          type="button"
          onClick={onHide}
          aria-label="Скрий реда от списъка"
          title="Скрий от списъка (нищо не се изтрива)"
          className={cn(
            "grid shrink-0 cursor-pointer place-items-center rounded-md text-cream-faint transition-colors hover:bg-surface-2 hover:text-cream focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
            fullWidth
              ? "size-10 border border-line"
              : "-m-1.5 size-10 lg:m-0 lg:size-auto lg:p-1.5",
          )}
        >
          <Icons.eyeOff className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

// Long sheet labels shortened for the compact specs strip.
const SHORT_SPEC_LABEL: Record<string, string> = {
  "Сорт грозде": "Сорт",
  Алкохол: "Алк",
};

/** Parse the parser's "Label: value · Label: value" spec line into pairs for a
 *  styled, read-only display. Splits on the FIRST ": " so values keep any colon. */
function parseSpecs(specs: string): Array<[label: string, value: string]> {
  return specs
    .split(" · ")
    .map((p) => {
      const i = p.indexOf(": ");
      return (i === -1 ? ["", p] : [p.slice(0, i), p.slice(i + 2)]) as [string, string];
    })
    .filter(([, v]) => v.trim().length > 0);
}

/* ---------------------------------------------------------------------------
   Panel building blocks
--------------------------------------------------------------------------- */
/** One uppercase section heading, so every block in the panel opens the same way. */
function SectionLabel({
  icon: Icon,
  children,
  tone = "muted",
}: {
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  tone?: "muted" | "brass";
}) {
  return (
    <span
      className={cn(
        "flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.12em]",
        tone === "brass" ? "text-brass" : "text-cream-muted",
      )}
    >
      <Icon className="size-3.5" /> {children}
    </span>
  );
}

/** Editable field that reads like the storefront text it will become: a quiet
 *  well at rest, a real input on hover/focus. 16px on mobile (iOS auto-zoom). */
const FIELD_BASE =
  "w-full rounded-lg border border-line/70 bg-surface-2/40 px-3 py-2 text-cream transition-colors " +
  "placeholder:text-cream-faint hover:border-line-strong hover:bg-surface-2/70 " +
  "focus:border-brass focus:bg-ink-2 focus:outline-none " +
  "disabled:cursor-not-allowed disabled:opacity-60";

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-cream-faint">
          {label}
        </span>
        {hint ? <span className="text-[10.5px] text-cream-faint/80">{hint}</span> : null}
      </span>
      {children}
    </label>
  );
}

/** Sheet facts as a scannable label-over-value grid instead of a run-on strip. */
function SpecsCard({ specs }: { specs: string }) {
  const pairs = parseSpecs(specs);
  if (pairs.length === 0) return null;
  return (
    <section className="space-y-2">
      <SectionLabel icon={Icons.sheet}>Данни от офертата</SectionLabel>
      <div className="flex flex-wrap gap-x-8 gap-y-3 rounded-xl border border-line bg-surface px-4 py-3">
        {pairs.map(([label, value]) => (
          <div key={label || value} className="min-w-0">
            {label ? (
              <div className="text-[10px] uppercase tracking-[0.14em] text-cream-faint">
                {SHORT_SPEC_LABEL[label] ?? label}
              </div>
            ) : null}
            <div className="mt-0.5 truncate text-[13.5px] font-medium text-cream" title={value}>
              {value}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * „What changed" banner at the top of the drawer, for a row already in the shop.
 * When the price or stock drifted from the file it's a loud amber callout naming
 * the difference (the price field below is highlighted to match); when nothing
 * changed it's a quiet line so the product isn't recreated by mistake. Everything
 * else in the drawer works as usual — edit, regenerate, or just push.
 */
function ShopMatchCallout({ row }: { row: ReviewRow }) {
  const live = row.live;
  if (!live) return null; // not checked, or a genuinely new product
  const drift = rowDrift(row);

  if (!drift) {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-line bg-surface-2/60 px-3 py-2 text-[12px] text-cream-muted">
        <Icons.check className="mt-0.5 size-3.5 shrink-0 text-cream-faint" />
        <span>
          Вече е в магазина{row.sku ? ` (код ${row.sku})` : ""}, без промяна в цена или наличност.
        </span>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-warning/40 bg-warning/10 px-3.5 py-3">
      <div className="flex items-center gap-2 text-[13px] font-semibold text-warning">
        <Icons.alert className="size-4 shrink-0" />
        Вече е в магазина, но нещо се е променило
      </div>
      <div className="mt-2 space-y-1.5 text-[12.5px] text-cream">
        {drift.price ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-cream-muted">Цена:</span>
            <span className="mono-num">онлайн {eur(drift.price.to)}</span>
            <Icons.arrowRight className="size-3 shrink-0 text-cream-faint" aria-hidden />
            <span className="mono-num font-semibold">във файла {eur(drift.price.from)}</span>
            <span className="text-[11px] text-cream-faint">
              (онлайн е {drift.price.delta > 0 ? "по-скъпо" : "по-евтино"} с{" "}
              {eur(Math.abs(drift.price.delta))})
            </span>
          </div>
        ) : null}
        {drift.oos ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-danger">Изчерпан онлайн (наличност 0)</span>
            {row.quantity ? (
              <span className="text-cream-muted">, а по файла имаш {row.quantity} бр.</span>
            ) : null}
          </div>
        ) : null}
      </div>
      <p className="mt-2 text-[11px] text-cream-faint">
        Полето „Цена“ отдолу вече е със стойността от файла. Провери го (или регенерирай текст и снимки),
        после качи както обикновено.
      </p>
    </div>
  );
}

function ProductPanel({
  row,
  categories,
  position,
  queueTotal,
  onPrev,
  onNext,
  onPatch,
  onGenerate,
  onGenerateImages,
  onGenerateSlide,
  onUploadSource,
  onUploadBrandLogo,
  onChange,
  onSubheadingChange,
  onConfirm,
  awaitingDupConfirm,
  onCancelDupConfirm,
  onClose,
  onSaveForFrina,
}: {
  row: ReviewRow;
  categories: CcCategory[];
  /** 1-based place in the queue of rows still awaiting review. */
  position: number;
  queueTotal: number;
  /** Absent at the ends of the queue — the arrow renders disabled. */
  onPrev?: () => void;
  onNext?: () => void;
  onPatch: (patch: Partial<ReviewRow>) => void;
  onGenerate: () => void;
  onGenerateImages: (manualSource?: string) => void;
  /** Generate/regenerate ONE image slide (Студио / Марка / Сцена) on its own. */
  onGenerateSlide: (slide: SlotKey, manualSource?: string) => Promise<void>;
  /** Upload the operator's own source photo; returns the stored URL after it is
   *  persisted as the row's source. */
  onUploadSource: (file: File) => Promise<string>;
  /** Upload the brand's real logo (stored once per brand) and redraw Марка. */
  onUploadBrandLogo: (file: File) => Promise<void>;
  onChange: (v: string) => void;
  onSubheadingChange: (v: string) => void;
  onConfirm: () => void;
  /** True once the reviewer clicked "create" on a likely-duplicate row, so the
   *  action area shows a "create anyway?" confirm instead of the normal button. */
  awaitingDupConfirm: boolean;
  onCancelDupConfirm: () => void;
  onClose: () => void;
  /** Operator side only: save the whole prepared batch for Frina (closes this
   *  panel and opens the save dialog). Absent when reviewing a saved batch. */
  onSaveForFrina?: () => void;
}) {
  const describing = row.status === "describing";
  const creating = row.status === "creating";
  const busy = describing || creating;
  const hasDesc = row.description.trim().length > 0;
  const words = hasDesc ? row.description.trim().split(/\s+/).length : 0;

  // The meta CloudCart will ship. Left alone it tracks the description (which is
  // exactly what the server does on create), so the field shows the real value
  // instead of an empty box that silently fills itself later.
  const seoAuto = toMetaDescription(row.description || "");
  const seoValue = row.seoDescription ?? seoAuto;
  const seoIsCustom = row.seoDescription != null;

  // Drift vs the live shop, if this row is already online — drives the „what
  // changed" callout and the highlight on the price field.
  const drift = rowDrift(row);
  // Matched in the shop by Код → the push updates it in place, not creates.
  const inShop = row.live != null;

  return (
    <div className="flex h-full max-h-[100dvh] flex-col sm:h-full sm:max-h-[92vh]">
      {/* Header — which product you're on, and how to move through the queue. */}
      <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-4 py-3 sm:px-5">
        <div className="min-w-0 flex-1">
          <h2 className="display truncate text-[15px] font-semibold tracking-[-0.02em]" title={row.name}>
            {row.name || "Без име"}
          </h2>
          <p className="mt-0.5 text-[11px] text-cream-faint">
            <span className="mono-num">
              {position} от {queueTotal}
            </span>{" "}
            за преглед
          </p>
        </div>
        {/* The ledger behind already carries the status; on a phone the title
            needs the room more. */}
        <span className="hidden sm:inline-flex">
          <StatusBadge status={row.status} />
        </span>
        <div className="flex items-center gap-1">
          <IconBtn label="Предишен продукт" onClick={onPrev} disabled={!onPrev || busy}>
            <Icons.chevronLeft className="size-4" />
          </IconBtn>
          <IconBtn label="Следващ продукт" onClick={onNext} disabled={!onNext || busy}>
            <Icons.chevronRight className="size-4" />
          </IconBtn>
          <IconBtn label="Затвори" onClick={onClose} disabled={busy}>
            <Icons.x className="size-4" />
          </IconBtn>
        </div>
      </header>

      {/* Body — text left, photos right, scrolling as one. */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* The single-column case needs minmax(0,1fr) too: an implicit `auto`
            track can't shrink below its content, so the panel overflowed the
            drawer on a phone. */}
        <div className="grid grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_21rem]">
          <div className="min-w-0 space-y-4 p-4 sm:p-5">
            {/* Already in the shop? Show what drifted, up top, before anything else. */}
            <ShopMatchCallout row={row} />

            {/* Read-only sheet facts — the exact data the description AI is handed. */}
            {row.specs ? <SpecsCard specs={row.specs} /> : null}

            {/* Duplicate check: an existing product this row looks like (or the
                reviewer's own mark), with the buttons to settle it. A Код match
                is covered by the shop callout above. */}
            {!inShop && (row.duplicate || row.dedupMark) ? (
              <DuplicateCallout
                dup={row.duplicate ?? null}
                alternatives={row.alternatives}
                offerPrice={row.price}
                state={dedupState(row)}
                mark={row.dedupMark}
                disabled={busy}
                onMark={(dedupMark) => onPatch({ dedupMark })}
              />
            ) : null}

            {/* What actually gets uploaded, kept separate from the offer facts
                above: that block is what the sheet said, this is what goes to
                CloudCart — and in a drawer it's the only place to correct it. */}
            <section className="space-y-2.5">
              <SectionLabel icon={Icons.tag}>Данни за продукта</SectionLabel>
              <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_1.4fr]">
                <Field label="Код">
                  <input
                    value={row.sku ?? ""}
                    placeholder="—"
                    disabled={busy}
                    onChange={(e) => onPatch({ sku: e.target.value || null })}
                    className={cn(FIELD_BASE, "mono-num text-base sm:text-[13px]")}
                  />
                </Field>
                <Field label="Цена" hint={drift?.price ? `онлайн ${eur(drift.price.to)}` : "EUR"}>
                  <div className="relative">
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      value={row.price == null ? "" : String(row.price)}
                      placeholder="—"
                      disabled={busy}
                      onChange={(e) =>
                        onPatch({ price: e.target.value === "" ? null : Number(e.target.value) })
                      }
                      className={cn(
                        FIELD_BASE,
                        "mono-num pr-7 text-base font-medium sm:text-[13px]",
                        // Native spinners would sit on top of the € suffix.
                        "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
                        // Price drifted from the live shop — call the field out.
                        drift?.price && "border-warning/60 ring-1 ring-warning/40",
                      )}
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[12px] text-cream-faint">
                      €
                    </span>
                  </div>
                </Field>
                <Field
                  label="Количество"
                  hint={row.live?.qty != null ? `онлайн ${row.live.qty} бр.` : "бр."}
                >
                  <input
                    type="number"
                    inputMode="numeric"
                    step="1"
                    min="0"
                    value={row.quantity == null ? "" : String(row.quantity)}
                    placeholder="0"
                    disabled={busy}
                    onChange={(e) =>
                      onPatch({
                        quantity:
                          e.target.value === ""
                            ? null
                            : Math.max(0, Math.floor(Number(e.target.value))),
                      })
                    }
                    className={cn(
                      FIELD_BASE,
                      "mono-num text-base font-medium sm:text-[13px]",
                      "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
                    )}
                  />
                </Field>
                <Field label="Категория">
                  <CategorySelect
                    categories={categories}
                    value={row.categoryId}
                    disabled={busy}
                    onChange={(id) => onPatch({ categoryId: id })}
                    className={cn(FIELD_BASE, "text-base sm:text-[13px]")}
                  />
                </Field>
              </div>

              {/* Stock tracking only matters on create: an update in place never
                  touches the existing product's tracking setting. */}
              {row.live == null ? (
                <>
                  {stockNotice(row) ? (
                    <p className="flex items-start gap-1.5 rounded-md bg-warning/10 px-2.5 py-2 text-[12px] text-warning">
                      <Icons.alert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                      <span>
                        {stockNotice(row) === "unknown"
                          ? "Няма количество във файла. Продуктът ще излезе в магазина като изчерпан (0 бр.), докато не въведеш наличност тук или в CloudCart."
                          : "Количеството е 0. Продуктът ще излезе в магазина като изчерпан и няма да може да се поръча."}
                      </span>
                    </p>
                  ) : null}
                  <label className="mt-1 flex cursor-pointer select-none items-start gap-2.5 text-[12.5px] text-cream-muted">
                    <input
                      type="checkbox"
                      checked={row.sellWithoutStock === true}
                      disabled={busy}
                      onChange={(e) => onPatch({ sellWithoutStock: e.target.checked })}
                      className="mt-0.5 size-4 shrink-0 accent-brass"
                    />
                    <span>
                      Продавай и без наличност
                      <span className="text-cream-faint">
                        {" "}· по подразбиране магазинът следи количеството и спира продажбата при 0 бр.
                        Отметни само ако продуктът се поръчва при доставчика.
                      </span>
                    </span>
                  </label>
                </>
              ) : null}
            </section>

            {/* The fields the shop renders, in the order it renders them, plus
                the SEO meta that rides along with them. */}
            <section className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SectionLabel icon={Icons.pen}>Текст за магазина</SectionLabel>
                {hasDesc && !busy ? (
                  <button
                    type="button"
                    onClick={onGenerate}
                    className="-mx-2 -my-2 flex items-center gap-1.5 rounded px-2 py-2 text-[11px] text-cream-faint transition-colors hover:text-brass"
                  >
                    <Icons.refresh className="size-3" /> Напиши наново с AI
                  </button>
                ) : null}
              </div>

              <Field label="Заглавие" hint="името на продукта в магазина">
                <input
                  value={row.name}
                  disabled={busy}
                  onChange={(e) => onPatch({ name: e.target.value })}
                  placeholder="напр. Червено вино Le Petit Balthazar Merlot 750мл. 11%"
                  className={cn(
                    FIELD_BASE,
                    "display text-base font-semibold tracking-[-0.02em] sm:text-[15.5px]",
                  )}
                />
              </Field>

              {/* Shop convention: category word + Cyrillic name + volume + ABV. */}
              <Field label="Подзаглавие" hint="редът точно под заглавието">
                <input
                  value={row.subheading ?? ""}
                  placeholder="напр. Уиски Аберлор 10 г. 700 мл 40%"
                  disabled={creating}
                  maxLength={120}
                  onChange={(e) => onSubheadingChange(e.target.value)}
                  className={cn(FIELD_BASE, "text-base text-cream-muted sm:text-[13px]")}
                />
              </Field>

              <div className="space-y-1.5">
                <Field label="SEO описание" hint="текстът в Google, до 160 знака">
                  <input
                    value={seoValue}
                    placeholder="Взима се от описанието, ако го оставиш празно."
                    disabled={creating}
                    maxLength={160}
                    // Empty means "derive it", which is what create actually
                    // does — storing "" would show „Ръчно написано“ while still
                    // shipping the derived meta.
                    onChange={(e) => onPatch({ seoDescription: e.target.value || undefined })}
                    className={cn(FIELD_BASE, "text-base text-cream-muted sm:text-[12.5px]")}
                  />
                </Field>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10.5px] text-cream-faint">
                    {seoIsCustom ? "Собствен текст." : "Автоматично от описанието."}
                  </span>
                  <span className="flex items-center gap-3">
                    {seoIsCustom ? (
                      <button
                        type="button"
                        onClick={() => onPatch({ seoDescription: undefined })}
                        className="-my-2 py-2 text-[10.5px] text-cream-faint underline-offset-2 transition-colors hover:text-brass hover:underline"
                      >
                        Върни автоматичното
                      </button>
                    ) : null}
                    <span className="mono-num text-[10.5px] text-cream-faint">{seoValue.length}/160</span>
                  </span>
                </div>
              </div>

              <Field label="Описание" hint="основният текст на страницата">
                {describing ? (
                  <div className="space-y-2.5 rounded-lg border border-line bg-surface-2/40 px-3 py-3">
                    <div className="flex items-center gap-2 text-[12px] text-cream-muted">
                      <Icons.loader className="size-3.5 animate-spin text-brass" /> Пиша описание…
                    </div>
                    <div className="h-3 w-full animate-pulse rounded bg-surface-2" />
                    <div className="h-3 w-11/12 animate-pulse rounded bg-surface-2" />
                    <div className="h-3 w-4/5 animate-pulse rounded bg-surface-2" />
                    <div className="h-3 w-2/3 animate-pulse rounded bg-surface-2" />
                  </div>
                ) : (
                  <Textarea
                    value={row.description}
                    disabled={creating}
                    onChange={(e) => onChange(e.target.value)}
                    placeholder="Напиши описанието тук, или го генерирай с AI от данните в офертата…"
                    className={cn(FIELD_BASE, "min-h-44 leading-relaxed sm:text-[13.5px]")}
                  />
                )}
              </Field>

              {!describing ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {hasDesc ? (
                    <span className="text-[11px] tabular-nums text-cream-faint">{words} думи</span>
                  ) : (
                    <span className="text-[11px] text-cream-faint">
                      AI пише подзаглавието и описанието от данните в офертата.
                    </span>
                  )}
                  {!hasDesc ? (
                    <Button variant="primary" size="sm" onClick={onGenerate} disabled={creating}>
                      <Icons.sparkles className="size-3.5" /> Генерирай с AI
                    </Button>
                  ) : null}
                </div>
              ) : null}

              {row.status === "error" && !hasDesc && row.error && !describing ? (
                <p className="flex items-start gap-1.5 text-[12px] text-danger">
                  <Icons.alert className="mt-px size-3.5 shrink-0" /> {row.error}
                </p>
              ) : null}
            </section>

            {/* The storefront cross-sell block, decided before the product
                exists. Same-brand siblings, ticked here, written on create. */}
            <RelatedProducts
              key={row.id}
              row={row}
              categoryName={categories.find((c) => c.id === row.categoryId)?.name ?? null}
              disabled={busy}
              onPatch={onPatch}
            />
          </div>

          {/* Images — 3-slide pipeline (clean white + AI scene + label close-up).
              Source ref photo is found via image search, then Valentin's prompts
              run on top. Takes ~1–3 minutes; the row keeps working. */}
          <div className="min-w-0 border-t border-line bg-surface-2/25 p-4 sm:p-5 md:border-l md:border-t-0">
            <ImagePanel
              key={row.id}
              row={row}
              onGenerate={onGenerateImages}
              onGenerateSlide={onGenerateSlide}
              onUploadSource={onUploadSource}
              onUploadBrandLogo={onUploadBrandLogo}
              onPatch={onPatch}
            />
          </div>
        </div>
      </div>

      {/* Footer — pinned, so „Потвърди и създай“ never scrolls out of reach. On a
          phone it stacks: helper text on top, the primary action full-width at
          the bottom, thumb-reachable. */}
      <div className="flex shrink-0 flex-col gap-3 border-t border-line bg-surface px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:px-5">
        {/* Batch-level hand-off, reachable from inside the panel (the top-bar
            button is hidden behind this drawer while it's open). Closes the
            panel and opens the save dialog. Operator side only. */}
        {onSaveForFrina && !awaitingDupConfirm ? (
          <Button variant="outline" size="sm" onClick={onSaveForFrina} disabled={busy}>
            <Icons.inbox className="size-3.5" /> Запази за Фрина
          </Button>
        ) : null}
        {row.status === "error" && hasDesc && row.error ? (
          <p className="flex items-start gap-1.5 text-[12px] text-danger">
            <Icons.alert className="mt-px size-3.5 shrink-0" /> {row.error}
          </p>
        ) : awaitingDupConfirm ? (
          <p className="text-[12px] text-warning">
            {row.duplicate
              ? <>Изглежда, че вече съществува: „{row.duplicate.name}“. Създай нов въпреки това?</>
              : "Маркиран е като дубликат. Създай нов въпреки това?"}
          </p>
        ) : inShop ? (
          <span className="text-[11.5px] text-cream-faint">
            Обновяваме съществуващия продукт (код {row.sku}). Снимките и връзките остават.
          </span>
        ) : !hasDesc ? (
          <span className="text-[11.5px] text-cream-faint">
            Описанието е задължително, преди да създадеш продукта.
          </span>
        ) : (
          <span className="text-[11.5px] text-cream-faint">
            След създаване се отваря следващият продукт.
          </span>
        )}
        {awaitingDupConfirm ? (
          <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
            <Button variant="ghost" size="sm" onClick={onCancelDupConfirm} disabled={busy}>
              Отказ
            </Button>
            <Button variant="danger" size="sm" onClick={onConfirm} disabled={busy || !hasDesc} className="flex-1 justify-center sm:flex-none">
              {creating ? <Icons.loader className="size-3.5 animate-spin" /> : <Icons.packagePlus className="size-3.5" />}
              Създай въпреки това
            </Button>
          </div>
        ) : (
          <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
            <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
              Затвори
            </Button>
            {/* Update needs no fresh description (she may only be fixing a price);
                create still requires one. */}
            <Button
              variant="primary"
              size="sm"
              onClick={onConfirm}
              disabled={busy || (!inShop && !hasDesc)}
              className="flex-1 justify-center sm:flex-none"
            >
              {creating ? (
                <Icons.loader className="size-3.5 animate-spin" />
              ) : inShop ? (
                <Icons.refresh className="size-3.5" />
              ) : (
                <Icons.packagePlus className="size-3.5" />
              )}
              {inShop ? "Потвърди и обнови" : "Потвърди и създай"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Square icon button for the drawer header — 40px hit area on touch, 32px on desktop. */
function IconBtn({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "grid size-10 place-items-center rounded-lg border border-line bg-surface text-cream-muted sm:size-8",
        "transition-colors hover:border-line-strong hover:bg-surface-2 hover:text-cream",
        "disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-line disabled:hover:bg-surface",
      )}
    >
      {children}
    </button>
  );
}

/* ---------------------------------------------------------------------------
   Related products (same-brand cross-links written on create)
--------------------------------------------------------------------------- */
/** CloudCart's own ceiling for the block, and the number Frina links by hand. */
const MAX_LINKS = 6;

type Sibling = {
  cloudcartId: number;
  name: string;
  image: string | null;
  price: number | null;
  category: string | null;
};

/**
 * The storefront „може да ви хареса" block, decided before the product exists.
 *
 * Candidates come from the SAME getBrandSiblings() the create route uses, so
 * what's ticked here is exactly what CloudCart gets. The first six are ticked
 * for you; the rest are there to swap in when the brand guess picks up a bottle
 * that doesn't belong. Nothing is linked that isn't visible on this screen.
 */
function RelatedProducts({
  row,
  categoryName,
  disabled,
  onPatch,
}: {
  row: ReviewRow;
  categoryName: string | null;
  disabled: boolean;
  onPatch: (patch: Partial<ReviewRow>) => void;
}) {
  const [loading, setLoading] = React.useState(true);
  const [candidates, setCandidates] = React.useState<Sibling[]>([]);
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<Sibling[] | null>(null);
  const [searching, setSearching] = React.useState(false);
  // Brand resolved but no vendor in the shop → the operator must set the brand by
  // hand after create (we don't auto-create vendors).
  const [vendorMissing, setVendorMissing] = React.useState(false);

  const selected = row.linkedIds;
  const rowId = row.id;
  const brandKey = row.brand ?? null;
  const nameKey = row.name;

  // Resolve candidates once per row. The default tick-set is written back to the
  // row so it survives closing the drawer, and so create sends a real list
  // rather than depending on this component still being mounted.
  // Mounted with key={row.id}, so a new row starts from the loading state
  // without setting it here. When only the NAME changes the existing cards stay
  // put until the new ones land, which reads better than flashing a skeleton.
  React.useEffect(() => {
    let alive = true;
    const params = new URLSearchParams();
    if (brandKey) params.set("brand", brandKey);
    if (nameKey) params.set("name", nameKey);
    if (categoryName) params.set("category", categoryName);
    fetch(`/api/catalog/related-products?${params}`)
      .then((r) => r.json())
      .then((d: { brand?: string | null; vendorId?: string | null; siblings?: Sibling[] }) => {
        if (!alive) return;
        const list = Array.isArray(d.siblings) ? d.siblings : [];
        setCandidates(list);
        setLoading(false);
        // Brand identified but no vendor found for it → warn (see below).
        setVendorMissing(Boolean(d.brand) && !d.vendorId);
        onPatch({
          linkedBrand: d.brand ?? null,
          vendorId: d.vendorId ?? null,
          // Only seed the ticks the first time. Re-seeding would silently undo
          // an operator who deliberately unticked everything.
          ...(selected === undefined
            ? { linkedIds: list.slice(0, MAX_LINKS).map((s) => s.cloudcartId) }
            : {}),
        });
      })
      .catch(() => {
        if (!alive) return;
        setCandidates([]);
        setLoading(false);
      });
    return () => {
      alive = false;
    };
    // Re-runs only when the row or its brand inputs change — `selected` and
    // `onPatch` are deliberately excluded so ticking doesn't refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowId, brandKey, nameKey, categoryName]);

  const picks = selected ?? [];
  const atCap = picks.length >= MAX_LINKS;

  const toggle = (id: number) => {
    if (picks.includes(id)) onPatch({ linkedIds: picks.filter((x) => x !== id) });
    else if (!atCap) onPatch({ linkedIds: [...picks, id] });
  };

  // Anything added by hand is appended so it renders (and stays ticked) even
  // though the brand lookup never returned it.
  const addManual = (s: Sibling) => {
    if (!candidates.some((c) => c.cloudcartId === s.cloudcartId)) {
      setCandidates((cur) => [...cur, s]);
    }
    if (!picks.includes(s.cloudcartId) && !atCap) {
      onPatch({ linkedIds: [...picks, s.cloudcartId] });
    }
    setSearchOpen(false);
    setQuery("");
    setResults(null);
  };

  const runSearch = async (q: string) => {
    setQuery(q);
    if (q.trim().length < 2) {
      setResults(null);
      return;
    }
    setSearching(true);
    try {
      const r = await fetch(`/api/catalog/related-products?q=${encodeURIComponent(q)}`);
      const d = (await r.json()) as { siblings?: Sibling[] };
      setResults(Array.isArray(d.siblings) ? d.siblings : []);
    } catch {
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  return (
    <section className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionLabel icon={Icons.link}>Свързани продукти</SectionLabel>
        {!loading && candidates.length > 0 ? (
          <span className="flex items-center gap-2 text-[11px] text-cream-faint">
            {row.linkedBrand ? (
              <span className="rounded-full bg-surface-2 px-2 py-px text-cream-muted">
                {row.linkedBrand}
              </span>
            ) : null}
            <span className="mono-num">
              {picks.length} от {MAX_LINKS}
            </span>
          </span>
        ) : null}
      </div>

      {/* No vendor for this brand yet: we set the brand automatically when the
          shop already has it, but a brand-new brand has to be created/assigned by
          hand in CloudCart. Shown before create so the operator knows to do it. */}
      {!loading && vendorMissing ? (
        <p className="flex items-start gap-1.5 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-[12px] text-warning">
          <Icons.alert className="mt-px size-3.5 shrink-0" />
          <span>
            {row.linkedBrand ? <b>{row.linkedBrand}</b> : "Марката"} няма доставчик в магазина —
            задай я ръчно в CloudCart след създаване.
          </span>
        </p>
      ) : null}

      {loading ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-[58px] animate-pulse rounded-lg border border-line bg-surface-2/40" />
          ))}
        </div>
      ) : candidates.length === 0 ? (
        <p className="text-[12px] text-cream-faint">
          Няма други продукти от тази марка в магазина.
        </p>
      ) : (
        <>
          <p className="text-[11.5px] text-cream-faint">
            Ще се покажат като „може да ви хареса“ на страницата на продукта, и той на техните.
          </p>
          {/* An implicit `auto` track can't shrink below its content, so a long
              product name would push the card past the drawer on a phone. The
              explicit minmax(0,1fr) is what lets `truncate` actually truncate. */}
          <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
            {candidates.map((s) => {
              const on = picks.includes(s.cloudcartId);
              const blocked = !on && atCap;
              return (
                <label
                  key={s.cloudcartId}
                  className={cn(
                    // The whole card is the hit area, comfortably over 44px.
                    "flex min-h-[58px] min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-2 transition-colors",
                    "focus-within:ring-2 focus-within:ring-brass/60",
                    on
                      ? "border-brass/50 bg-brass/5"
                      : "border-line bg-surface hover:border-line-strong",
                    (blocked || disabled) && "cursor-not-allowed opacity-40",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={disabled || blocked}
                    onChange={() => toggle(s.cloudcartId)}
                    className="size-4 shrink-0 accent-brass"
                  />
                  <ProductThumb name={s.name} image={s.image} size={34} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] text-cream" title={s.name}>
                      {s.name}
                    </span>
                    <span className="mono-num block text-[11px] text-cream-faint">
                      {eur(s.price)}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>

          {atCap ? (
            <p className="text-[11px] text-cream-faint">
              Максимум {MAX_LINKS} продукта. Махни един, за да добавиш друг.
            </p>
          ) : null}

          {searchOpen ? (
            <div className="space-y-2 rounded-lg border border-line bg-surface-2/30 p-2.5">
              <input
                autoFocus
                value={query}
                disabled={disabled}
                placeholder="Търси продукт по име…"
                onChange={(e) => runSearch(e.target.value)}
                className={cn(FIELD_BASE, "text-base sm:text-[13px]")}
              />
              {searching ? (
                <p className="flex items-center gap-1.5 text-[11px] text-cream-faint">
                  <Icons.loader className="size-3 animate-spin" /> Търся…
                </p>
              ) : results?.length === 0 ? (
                <p className="text-[11px] text-cream-faint">Няма съвпадения.</p>
              ) : (
                (results ?? []).map((s) => (
                  <button
                    key={s.cloudcartId}
                    type="button"
                    onClick={() => addManual(s)}
                    disabled={atCap}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors",
                      "hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-40",
                    )}
                  >
                    <ProductThumb name={s.name} image={s.image} size={26} />
                    <span className="min-w-0 flex-1 truncate text-[12px] text-cream">{s.name}</span>
                    <Icons.plus className="size-3.5 shrink-0 text-cream-faint" />
                  </button>
                ))
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              disabled={disabled || atCap}
              className={cn(
                "-mx-2 flex items-center gap-1.5 rounded px-2 py-2 text-[11px] text-cream-faint",
                "transition-colors hover:text-brass disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-cream-faint",
              )}
            >
              <Icons.plus className="size-3" /> Добави друг продукт
            </button>
          )}
        </>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------------------
   Possible-duplicate callout
--------------------------------------------------------------------------- */
function DuplicateCallout({
  dup,
  alternatives,
  offerPrice,
  state,
  mark,
  disabled,
  onMark,
}: {
  dup: DuplicateMatch | null;
  alternatives?: DuplicateMatch[];
  offerPrice: number | null;
  /** dedupState(row): the verdict after the reviewer's own mark. */
  state: "duplicate" | "possible" | "none";
  mark?: ReviewRow["dedupMark"];
  disabled?: boolean;
  /** Set or clear the reviewer's mark (undefined = back to the automatic check). */
  onMark: (mark: ReviewRow["dedupMark"]) => void;
}) {
  const strong = state !== "none";
  // % the offer price sits above/below the price we already list. A wide gap is
  // the tell-tale of a false positive (e.g. a €12 wine matched to a €40 bottle).
  const delta =
    dup && offerPrice != null && dup.price != null && dup.price !== 0
      ? Math.round(((offerPrice - dup.price) / dup.price) * 100)
      : null;
  const pct = dup ? Math.round(dup.confidence * 100) : null;
  const title =
    mark === "duplicate"
      ? "Маркиран като дубликат"
      : mark === "not-duplicate"
        ? "Отбелязан като нов продукт"
        : state === "duplicate"
          ? "Вече го има в магазина"
          : "Възможен дубликат: провери";

  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-xl border px-3.5 py-3",
        state === "possible" ? "border-warning/40 bg-warning/5" : "border-line bg-surface",
      )}
    >
      <div
        className={cn(
          "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full",
          state === "possible" ? "bg-warning/15 text-warning" : "bg-surface-2 text-cream-muted",
        )}
      >
        {state === "duplicate" ? (
          <Icons.copy className="size-3.5" />
        ) : state === "possible" ? (
          <Icons.alert className="size-3.5" />
        ) : (
          <Icons.check className="size-3.5" />
        )}
      </div>

      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className={cn(
              "text-[12px] font-semibold",
              state === "possible" ? "text-warning" : strong ? "text-cream" : "text-cream-muted",
            )}
          >
            {title}
          </span>
          {pct != null && dup?.by !== "code" ? (
            <span className="mono-num rounded-full bg-surface-2 px-2 py-px text-[10.5px] font-medium text-cream-faint">
              {pct}% съвпадение на думите
            </span>
          ) : null}
          {dup?.oldSince ? (
            <span
              className="rounded-full bg-surface-2 px-2 py-px text-[10.5px] font-medium text-cream-faint"
              title={`Последна промяна в магазина: ${dup.oldSince}. Ботовете не обработват този продукт, но той съществува, затова не го създавай наново.`}
            >
              {oldProductLabel(dup.oldSince)}
            </span>
          ) : null}
        </div>

        {dup ? (
          <>
            {dup.url ? (
              <a
                href={dup.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex max-w-full items-center gap-1 text-[13px] font-medium text-cream underline-offset-2 hover:text-brass hover:underline"
              >
                <span className="truncate">{dup.name}</span>
                <Icons.external className="size-3 shrink-0 text-cream-faint" />
              </a>
            ) : (
              <p className="truncate text-[13px] font-medium text-cream">{dup.name}</p>
            )}

            {state === "possible" && dup.reasons?.length ? (
              <p className="text-[11.5px] text-cream-muted">Разлика: {dup.reasons.join(", ")}</p>
            ) : null}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
              <span className="text-cream-muted">
                в магазина <span className="mono-num font-medium text-cream">{eur(dup.price)}</span>
              </span>
              {offerPrice != null ? (
                <span className="text-cream-muted">
                  в офертата <span className="mono-num font-medium text-cream">{eur(offerPrice)}</span>
                </span>
              ) : null}
              {delta != null ? (
                <span className="mono-num rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-cream-muted">
                  {delta > 0 ? "+" : ""}
                  {delta}% разлика
                </span>
              ) : null}
            </div>
          </>
        ) : null}

        {alternatives && alternatives.length > 0 ? (
          <div className="text-[11px] text-cream-faint">
            Друг близък:{" "}
            {alternatives.map((a, i) => (
              <span key={a.productId} className="block py-1.5 md:inline md:py-0">
                {i > 0 ? <span className="hidden md:inline">, </span> : null}
                {a.url ? (
                  <a
                    href={a.url}
                    target="_blank"
                    rel="noreferrer"
                    className="hover:text-brass hover:underline"
                  >
                    {a.name}
                  </a>
                ) : (
                  a.name
                )}
              </span>
            ))}
          </div>
        ) : null}

        {/* The reviewer settles it. Only a flag on this review row: nothing is
            deleted and the shop is not touched. */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {state !== "duplicate" ? (
            <Button variant="secondary" size="sm" disabled={disabled} onClick={() => onMark("duplicate")}>
              <Icons.copy className="size-3.5" /> Маркирай като дубликат
            </Button>
          ) : null}
          {state !== "none" ? (
            <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onMark("not-duplicate")}>
              <Icons.packagePlus className="size-3.5" /> Не е дубликат, нов е
            </Button>
          ) : null}
          {mark ? (
            <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onMark(undefined)}>
              <Icons.undo className="size-3.5" /> Махни моята отметка
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Per-row image-generation panel
--------------------------------------------------------------------------- */
/** Human labels for the three image slides. One source of truth, shared by the
 *  image panel, the note editor and the ledger's problem chip. */
const SLOT_LABELS: Record<"clean" | "scene" | "brand", string> = {
  clean: "Студио",
  brand: "Марка",
  scene: "Сцена",
};

const IMAGE_SLOTS: {
  key: "clean" | "scene" | "brand";
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { key: "clean", label: SLOT_LABELS.clean, icon: Icons.wine },
  { key: "brand", label: SLOT_LABELS.brand, icon: Icons.stamp },
  { key: "scene", label: SLOT_LABELS.scene, icon: Icons.image },
];

type SlotKey = "clean" | "scene" | "brand";

function ImagePanel({
  row,
  onGenerate,
  onGenerateSlide,
  onUploadSource,
  onUploadBrandLogo,
  onPatch,
}: {
  row: ReviewRow;
  onGenerate: (manualSource?: string) => void;
  onGenerateSlide: (slide: SlotKey, manualSource?: string) => Promise<void>;
  onUploadSource: (file: File) => Promise<string>;
  onUploadBrandLogo: (file: File) => Promise<void>;
  onPatch: (patch: Partial<ReviewRow>) => void;
}) {
  const status = row.imageStatus ?? "idle";
  // Optional pasted source. Empty = auto-search (works locally; blocked in the
  // cloud, where pasting a link is the way to generate).
  const [manual, setManual] = React.useState("");
  // Which single slot is regenerating on its own (the per-slot buttons). Kept
  // apart from row.imageStatus, which the „всички" flow uses, so redoing just the
  // scene never blanks the finished studio + brand tiles.
  const [busySlot, setBusySlot] = React.useState<SlotKey | null>(null);
  // The operator's own photo: use it exactly as sent (skip the white-studio
  // composite) when ticked; otherwise it goes through the house style.
  const [asIs, setAsIs] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const logoInputRef = React.useRef<HTMLInputElement>(null);
  // Which image the operator is writing a problem note about (null = editor
  // closed). Clicking a photo's flag opens its note field below the grid.
  const [flagSlot, setFlagSlot] = React.useState<SlotKey | null>(null);
  // Write/clear a free-text problem note for one image. Empty text drops the
  // key so the flag clears; the whole `imageIssues` object is persisted with
  // the rest of the row (batch PATCH / sessionStorage) automatically.
  const setImageIssue = (slot: SlotKey, text: string) => {
    const next: Partial<Record<SlotKey, string>> = { ...(row.imageIssues ?? {}) };
    if (text.trim()) next[slot] = text;
    else delete next[slot];
    onPatch({ imageIssues: next });
  };
  // Clicked slide, shown full-size in the lightbox below (was a new browser tab).
  const [preview, setPreview] = React.useState<{ url: string; label: string } | null>(null);
  const go = () => onGenerate(manual.trim() || undefined);
  // Prefer the progressive slots; fall back to the old flat urls array (rows
  // generated before per-slot tracking) by its [clean, scene, brand] order.
  const slots =
    row.imageSlots && Object.keys(row.imageSlots).length
      ? row.imageSlots
      : row.imageUrls?.length
        ? { clean: row.imageUrls[0], scene: row.imageUrls[1], brand: row.imageUrls[2] }
        : {};
  const generating = status === "generating";
  const started = generating || status === "ready" || Object.keys(slots).length > 0;
  // Regenerate one slide, spinning only that tile. Ignored while the whole-panel
  // run or another single slot is already working, so two jobs can't race on the
  // same row.
  const genSlot = async (slide: SlotKey) => {
    if (busySlot || generating) return;
    setBusySlot(slide);
    try {
      await onGenerateSlide(slide, manual.trim() || undefined);
    } catch {
      // The error is surfaced on the row (imageError); the spinner clears below.
    } finally {
      setBusySlot(null);
    }
  };

  // Upload the operator's own photo, set it as the row's source, and redraw the
  // two slides that depend on the bottle photo. Brand is never touched. Reuses
  // onGenerateSlide so each tile shows the existing per-slot spinner (busySlot).
  const onPickFile = async (file: File | undefined) => {
    if (!file || uploading || busySlot || generating) return;
    setUploading(true);
    try {
      const url = await onUploadSource(file); // POSTs + persists imageSource
      if (asIs) {
        // Hero = the photo exactly as sent; only the scene is AI-drawn from it.
        onPatch({ imageSlots: { ...(row.imageSlots ?? {}), clean: url } });
        setBusySlot("scene");
        try {
          await onGenerateSlide("scene", url);
        } finally {
          setBusySlot(null);
        }
      } else {
        // House style: redraw the studio shot and the scene from the photo.
        for (const slide of ["clean", "scene"] as SlotKey[]) {
          setBusySlot(slide);
          try {
            await onGenerateSlide(slide, url);
          } finally {
            setBusySlot(null);
          }
        }
      }
    } catch {
      // Both onUploadSource and onGenerateSlide surface their own failures on the
      // row (imageError), so there is nothing to do here but stop the spinner.
    } finally {
      setUploading(false);
    }
  };

  // Upload the brand's real logo. Only the Марка tile spins (busySlot); the
  // studio and scene slides are untouched.
  const onPickLogo = async (file: File | undefined) => {
    if (!file || uploading || busySlot || generating) return;
    setUploading(true);
    setBusySlot("brand");
    try {
      await onUploadBrandLogo(file);
    } catch {
      // Surfaced on the row (imageError) by onUploadBrandLogo.
    } finally {
      setBusySlot(null);
      setUploading(false);
    }
  };
  // The Марка slide is only the brand name typed in a font: ask for the real logo.
  const brandIsTyped = Boolean(slots.brand) && row.brandSlideSource === "typed";

  return (
    <section className="md:sticky md:top-0">
      <header className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
        <SectionLabel icon={Icons.image}>Снимки</SectionLabel>
        {status === "ready" ? (
          <button
            type="button"
            onClick={go}
            className="-mx-2 -my-2 flex items-center gap-1.5 rounded px-2 py-2 text-[11px] text-cream-faint transition-colors hover:text-brass"
          >
            <Icons.refresh className="size-3" /> Регенерирай
          </button>
        ) : null}
      </header>

      {/* Storefront order: the first slide is the product's main photo, so it
          gets the hero and the other two sit under it as thumbs. Empty slots
          stay visible — the slot IS the explanation of what you'll get. */}
      <div className="grid grid-cols-2 gap-2">
        {IMAGE_SLOTS.map((s, i) => {
          const u = slots[s.key];
          const hero = i === 0;
          const busy = busySlot === s.key;
          return (
            <div key={s.key} className={cn("relative min-w-0 space-y-1.5", hero && "col-span-2")}>
              {u ? (
                <button
                  type="button"
                  onClick={() => setPreview({ url: u, label: s.label })}
                  title={`${s.label} — виж голяма`}
                  className={cn(
                    "group relative block w-full overflow-hidden rounded-lg border border-line bg-surface-2/40 transition-colors hover:border-brass",
                    "aspect-square",
                  )}
                >
                  {/* Remote Storage URLs — plain <img> avoids Next/Image domain config.
                      object-contain (not cover) so the square slide is shown whole,
                      never cropped. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={u} alt={s.label} className="size-full bg-white object-contain" />
                  <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-cream/70 py-1 text-[10px] text-ink opacity-0 transition-opacity group-hover:opacity-100">
                    <Icons.eye className="size-3" /> Виж
                  </span>
                </button>
              ) : (
                <div
                  className={cn(
                    "flex w-full flex-col items-center justify-center gap-1.5 rounded-lg border bg-surface-2/30",
                    "aspect-square",
                    busy || generating ? "border-line" : "border-dashed border-line-strong",
                  )}
                >
                  {busy || generating ? (
                    <Icons.loader className="size-5 animate-spin text-brass" />
                  ) : (
                    <>
                      <s.icon className={cn("text-cream-faint/70", hero ? "size-7" : "size-5")} />
                      {/* Generate JUST this slide. The scene leans on the studio
                          slide as its source, so „само сцената" works even in the
                          cloud where the auto image-search is blocked. */}
                      <button
                        type="button"
                        onClick={() => genSlot(s.key)}
                        className="mt-0.5 inline-flex min-h-9 items-center gap-1 rounded-md border border-line-strong bg-surface-2/60 px-2.5 py-1.5 text-[10px] font-medium uppercase tracking-[0.08em] text-cream-muted transition-colors hover:border-brass hover:text-brass sm:min-h-0 sm:px-2 sm:py-1 sm:text-[9.5px]"
                      >
                        <Icons.sparkles className="size-3" /> Генерирай
                      </button>
                    </>
                  )}
                </div>
              )}
              {/* Regenerating a FILLED slot: dim it and spin over the old image,
                  which stays visible so the tile reads as „working", not empty. */}
              {u && busy ? (
                <div className="absolute inset-0 z-10 flex items-center justify-center rounded-lg bg-ink/45">
                  <Icons.loader className="size-6 animate-spin text-brass" />
                </div>
              ) : null}
              {/* Regenerate JUST this slide — mirror of the flag, top-left corner. */}
              {u && !busy && !generating ? (
                <button
                  type="button"
                  onClick={() => genSlot(s.key)}
                  aria-label={`Генерирай наново „${s.label}"`}
                  title={`Генерирай наново „${s.label}"`}
                  className="absolute left-1.5 top-1.5 z-10 inline-flex size-9 items-center justify-center rounded-md border border-line bg-cream/85 text-ink/70 shadow-sm transition-colors hover:bg-cream hover:text-brass focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass sm:size-7"
                >
                  <Icons.refresh className="size-3.5" />
                </button>
              ) : null}
              {/* Flag THIS image — a corner button (sibling of the preview button,
                  never nested) that opens its free-text note editor below. Amber
                  once a note exists, so a flagged photo reads at a glance. */}
              {u ? (
                <button
                  type="button"
                  onClick={() => setFlagSlot(s.key)}
                  aria-label={`Отбележи проблем с „${s.label}"`}
                  title={`Отбележи проблем с „${s.label}"`}
                  className={cn(
                    "absolute right-1.5 top-1.5 z-10 inline-flex size-9 items-center justify-center rounded-md border shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass sm:size-7",
                    row.imageIssues?.[s.key]?.trim()
                      ? "border-warning bg-warning text-ink"
                      : "border-line bg-cream/85 text-ink/70 hover:bg-cream hover:text-ink",
                  )}
                >
                  <Icons.flag className="size-3.5" />
                </button>
              ) : null}
              <div className="truncate text-center text-[10.5px] font-medium uppercase tracking-[0.08em] text-cream-muted">
                <span className="mono-num text-brass">{i + 1}</span> {s.label}
              </div>
            </div>
          );
        })}
      </div>

      {/* Истинското лого на марката: качва се веднъж и се ползва за всички
          продукти от тази марка (brand-logos/<марка>.png). Жълто, когато
          слайдът „Марка" е само името, написано с шрифт. */}
      <div
        className={cn(
          "mt-3 space-y-2 rounded-lg border p-2.5",
          brandIsTyped
            ? "border-warning/40 bg-warning/5"
            : "border-dashed border-line-strong bg-surface-2/20",
        )}
      >
        <input
          ref={logoInputRef}
          type="file"
          accept="image/png,image/svg+xml,image/jpeg,image/webp,.svg"
          className="hidden"
          onChange={(e) => {
            onPickLogo(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        {brandIsTyped ? (
          <p className="flex items-start gap-1.5 text-[11px] leading-snug text-warning">
            <Icons.alert className="mt-px size-3.5 shrink-0" />
            Не намерихме истинското лого, качи го веднъж и ще се ползва за всички продукти от тази марка.
          </p>
        ) : null}
        <button
          type="button"
          disabled={uploading || busySlot != null || generating}
          onClick={() => logoInputRef.current?.click()}
          className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-md border border-line-strong bg-surface-2/60 px-2 py-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-cream-muted transition-colors hover:border-brass hover:text-brass focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass disabled:opacity-50 sm:min-h-0"
        >
          {uploading && busySlot === "brand" ? (
            <Icons.loader className="size-3.5 animate-spin" />
          ) : (
            <Icons.stamp className="size-3.5" />
          )}
          Качи лого на марката
        </button>
        <p className="text-[10.5px] leading-snug text-cream-faint">
          {row.brandSlideSource === "uploaded" && row.brandSlideLabel
            ? `Ползва се каченото лого на „${row.brandSlideLabel}“ за всички продукти от марката.`
            : "PNG, SVG, JPG или WebP, най-добре тъмно лого на прозрачен или бял фон."}
        </p>
      </div>

      {/* Качи своя снимка, прегенерира студийната снимка и сцената от нея.
          Марката не се пипа (тя идва от името на бранда, не от снимката). */}
      <div className="mt-3 space-y-2 rounded-lg border border-dashed border-line-strong bg-surface-2/20 p-2.5">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            onPickFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          disabled={uploading || busySlot != null || generating}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-line-strong bg-surface-2/60 px-2 py-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-cream-muted transition-colors hover:border-brass hover:text-brass disabled:opacity-50"
        >
          {uploading ? (
            <Icons.loader className="size-3.5 animate-spin" />
          ) : (
            <Icons.upload className="size-3.5" />
          )}
          Качи своя снимка
        </button>
        <label className="flex cursor-pointer items-center gap-2 text-[10.5px] text-cream-faint">
          <input
            type="checkbox"
            checked={asIs}
            onChange={(e) => setAsIs(e.target.checked)}
            className="size-3.5 accent-brass"
          />
          Използвай точно както е качена (без студийна обработка)
        </label>
      </div>

      {/* Free-text problem note for the flagged image. Opens under the grid when
          a photo's flag is clicked; saved on the row, so it survives closing the
          drawer and is collected for later analysis of what the pipeline got
          wrong. */}
      {flagSlot ? (
        <div className="mt-3 space-y-2 rounded-lg border border-warning/40 bg-warning/5 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-warning">
              <Icons.flag className="size-3.5" /> Проблем с „{SLOT_LABELS[flagSlot]}“
            </span>
            <button
              type="button"
              onClick={() => setFlagSlot(null)}
              className="flex items-center gap-1 rounded px-1.5 py-1 text-[10.5px] text-cream-faint transition-colors hover:text-cream"
            >
              <Icons.x className="size-3" /> Затвори
            </button>
          </div>
          <textarea
            key={flagSlot}
            autoFocus
            value={row.imageIssues?.[flagSlot] ?? ""}
            onChange={(e) => setImageIssue(flagSlot, e.target.value)}
            placeholder="Какво не е наред с тази снимка? напр. грешна бутилка, воден знак, отрязана…"
            rows={2}
            className={cn(FIELD_BASE, "resize-y text-base sm:text-[12px]")}
          />
          {row.imageIssues?.[flagSlot]?.trim() ? (
            <button
              type="button"
              onClick={() => setImageIssue(flagSlot, "")}
              className="flex items-center gap-1 text-[10.5px] text-cream-faint transition-colors hover:text-danger"
            >
              <Icons.x className="size-3" /> Премахни бележката
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Full-size preview, in-app. Same native <dialog> as the review panel, so
          Esc/backdrop-close and focus trapping come for free; it stacks in the
          top layer above the panel it opens from. */}
      <ReviewDialog
        open={preview !== null}
        onClose={() => setPreview(null)}
        label={preview ? `${preview.label} — преглед` : "Преглед на снимка"}
        className="w-[min(44rem,92vw)] border-0 bg-transparent shadow-none"
      >
        {preview ? (
          <figure className="m-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={preview.url}
              alt={preview.label}
              className="block max-h-[78vh] w-full rounded-xl bg-white object-contain"
            />
            <figcaption className="mt-2.5 flex items-center justify-between gap-3">
              <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-cream-muted">
                {preview.label}
              </span>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="flex items-center gap-1 rounded px-2 py-1.5 text-[11px] text-cream-muted transition-colors hover:text-brass"
              >
                <Icons.x className="size-3.5" /> Затвори
              </button>
            </figcaption>
          </figure>
        ) : null}
      </ReviewDialog>

      {!started ? (
        <div className="mt-3.5 space-y-2.5 border-t border-line pt-3.5">
          <Field label="Връзка към снимка" hint="по избор">
            <input
              type="url"
              inputMode="url"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              placeholder="https://…"
              className={cn(FIELD_BASE, "text-base sm:text-[12px]")}
            />
          </Field>
          <Button variant="secondary" size="sm" className="w-full" onClick={go}>
            <Icons.sparkles className="size-3.5" /> Генерирай снимките
          </Button>
          {status === "error" && row.imageError ? (
            <p className="flex items-start gap-1.5 text-[11.5px] text-danger">
              <Icons.alert className="mt-px size-3 shrink-0" /> {row.imageError}
            </p>
          ) : null}
          <p className="text-[10.5px] leading-snug text-cream-faint">
            Студио и Марка излизат веднага, Сцена (AI) отнема няколко минути. Без връзка снимката се търси по име (работи локално).
          </p>
        </div>
      ) : (
        <div className="mt-3 space-y-1.5">
          {(status === "ready" || status === "error") && row.imageError ? (
            <p className="flex items-start gap-1.5 text-[10.5px] text-warning">
              <Icons.alert className="mt-px size-3 shrink-0" /> {row.imageError}
            </p>
          ) : null}
          <p className="flex items-start gap-1.5 text-[10.5px] leading-snug text-cream-faint">
            {generating ? (
              <>
                <Icons.loader className="mt-px size-3 shrink-0 animate-spin text-brass" />
                Студио и Марка са готови. Сцената (AI) се генерира, обикновено 1 до 5 минути (най-много 8).
              </>
            ) : (
              <>
                <Icons.check className="mt-px size-3 shrink-0 text-success" />
                Готово. Кликни върху снимка, за да я видиш голяма.
              </>
            )}
          </p>
        </div>
      )}
    </section>
  );
}
