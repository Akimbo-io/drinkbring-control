"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { Table, THead, TBody, Tr, Th, Td } from "@/components/ui/table";
import { eur } from "@/lib/format";
import { resolveCategoryId, applyCategoryNamePrefix } from "@/lib/category-map";
import type { CcCategory } from "@/lib/cloudcart";
import type { DuplicateMatch } from "@/lib/catalog-dedup";
import { CategorySelect } from "@/components/catalog/category-select";
import { CheckBox } from "@/components/catalog/check-box";
import { ReviewSelectionBar } from "@/components/catalog/review-selection-bar";
import {
  readStored,
  saveState,
  clearReview,
  rowGroup,
  rowVolume,
  dedupState,
  flaggedImages,
  type ReviewRow,
  type ReviewState,
  type RowGroup,
} from "@/lib/sheet-review-store";
import { StatusBadge, CellInput, ReviewDialog } from "@/components/catalog/review/parts";
import { GROUP_ORDER, GROUP_META, SectionHeaderRow, GroupTab, Stat } from "@/components/catalog/review/groups";
import type { SlotKey } from "@/components/catalog/review/image-panel";
import { ProductPanel } from "@/components/catalog/review/product-panel";
import { RowSignals, RowAction } from "@/components/catalog/review/row";
import { SaveForFrinaDialog } from "@/components/catalog/review/save-dialog";
import { generateSceneAsync } from "@/components/catalog/review/scene";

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
