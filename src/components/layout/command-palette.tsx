"use client";

/**
 * Global search / command palette (Ctrl+K / ⌘K).
 *
 * Hand-rolled combobox over the app's fixed-overlay modal pattern
 * (useDialogA11y). Two result groups:
 *   - Навигация: instant filter over nav-config items, Enter navigates.
 *   - Продукти: debounced (250ms) lookup via /api/products/search,
 *     Enter opens the product page in the shop (new tab, noopener).
 */

import * as React from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { Icons } from "@/components/ui/icons";
import { useDialogA11y } from "@/components/ui/use-dialog-a11y";
import { navSections } from "./nav-config";
import { useLocale } from "./locale-provider";

type ProductHit = {
  sku: string | null;
  name: string;
  category: string | null;
  brand_name: string | null;
  price: number | null;
  currency: string | null;
  image: string | null;
  url: string | null;
};

type PaletteItem =
  | { kind: "nav"; href: string; label: string; icon: keyof typeof Icons }
  | { kind: "product"; product: ProductHit };

const TITLE_ID = "command-palette-title";

function formatPrice(p: ProductHit): string {
  if (p.price == null) return "—";
  const c = p.currency === "EUR" ? "€" : (p.currency ?? "");
  return `${p.price.toFixed(2)} ${c}`.trim();
}

// Platform-aware shortcut hint, hydration-safe: the server snapshot renders
// the Mac glyph; right after hydration the client snapshot swaps in "Ctrl K"
// on Windows/Linux without a mismatch warning.
const noopSubscribe = () => () => {};
const isMacClient = () => /Mac|iPhone|iPad/.test(navigator.platform);
const isMacServer = () => true;

export function CommandPalette() {
  const router = useRouter();
  const { t } = useLocale();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [products, setProducts] = React.useState<ProductHit[] | null>(null);
  const [searching, setSearching] = React.useState(false);
  const [searchError, setSearchError] = React.useState<string | null>(null);
  const [activeIndex, setActiveIndex] = React.useState(0);
  const isMacLike = React.useSyncExternalStore(noopSubscribe, isMacClient, isMacServer);
  const shortcutLabel = isMacLike ? "⌘K" : "Ctrl K";

  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const searchSeq = React.useRef(0);
  const baseId = React.useId();
  const listboxId = `${baseId}-listbox`;
  const optionId = (index: number) => `${baseId}-option-${index}`;

  const close = React.useCallback(() => {
    searchSeq.current++; // drop any in-flight search response
    setOpen(false);
    setQuery("");
    setProducts(null);
    setSearching(false);
    setSearchError(null);
    setActiveIndex(0);
  }, []);

  // Query edits drive the product-search lifecycle from the event handler
  // (not an effect) — same pattern as the Video Studio search.
  const onQueryChange = React.useCallback((value: string) => {
    setQuery(value);
    setActiveIndex(0);
    if (value.trim().length >= 2) {
      setSearching(true);
      setSearchError(null);
    } else {
      searchSeq.current++; // invalidate anything still in flight
      setProducts(null);
      setSearching(false);
      setSearchError(null);
    }
  }, []);

  const { panelRef, panelProps } = useDialogA11y({
    onClose: close,
    titleId: TITLE_ID,
    enabled: open,
  });

  // Ctrl+K / ⌘K opens the palette from anywhere — including while typing in
  // another input (standard palette behavior; the modifier combo never
  // inserts text, so there is nothing to suppress). e.code covers the
  // physical K key on the Bulgarian keyboard layout too.
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      const isK =
        event.code === "KeyK" ||
        event.key === "k" ||
        event.key === "K" ||
        event.key === "к" ||
        event.key === "К";
      if (!isK) return;
      event.preventDefault();
      setOpen(true);
      // Already open: re-select the query so the next keystroke replaces it.
      inputRef.current?.select();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const trimmed = query.trim();
  const productSearchActive = trimmed.length >= 2;

  // Debounced product lookup; sequence counter drops stale responses.
  React.useEffect(() => {
    if (!open || !productSearchActive) return;
    const seq = ++searchSeq.current;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/products/search?q=${encodeURIComponent(trimmed)}`,
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { products?: ProductHit[] };
        if (searchSeq.current === seq) setProducts(data.products ?? []);
      } catch {
        if (searchSeq.current === seq) {
          setProducts(null);
          setSearchError("Търсенето не успя. Опитай отново.");
        }
      } finally {
        if (searchSeq.current === seq) setSearching(false);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [open, productSearchActive, trimmed]);

  // Group (a): instant filter over nav items.
  const navItems = React.useMemo<PaletteItem[]>(() => {
    const needle = trimmed.toLowerCase();
    const out: PaletteItem[] = [];
    for (const section of navSections) {
      for (const item of section.items) {
        const label = t(item.labelKey);
        if (needle && !label.toLowerCase().includes(needle)) continue;
        out.push({ kind: "nav", href: item.href, label, icon: item.icon });
      }
    }
    return out;
  }, [trimmed, t]);

  // Group (b): products from the API. Gated on the 2-char threshold AND the
  // loading/error states so the keyboard list never contains options that the
  // listbox is not actually showing (stale results while "Търсим…" is up).
  const productItems = React.useMemo<PaletteItem[]>(
    () =>
      productSearchActive && !searching && !searchError
        ? (products ?? []).map((product) => ({ kind: "product", product }))
        : [],
    [products, productSearchActive, searching, searchError],
  );

  const items = React.useMemo(
    () => [...navItems, ...productItems],
    [navItems, productItems],
  );

  // Keep the active option in bounds as result sets change.
  if (activeIndex !== 0 && activeIndex >= items.length) setActiveIndex(0);
  const activeItem = items[activeIndex];

  const activate = React.useCallback(
    (item: PaletteItem) => {
      if (item.kind === "nav") {
        close();
        router.push(item.href);
        return;
      }
      if (!item.product.url) return;
      // New tab without window.opener — equivalent of rel="noopener noreferrer".
      window.open(item.product.url, "_blank", "noopener,noreferrer");
      close();
    },
    [close, router],
  );

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (items.length) setActiveIndex((i) => (i + 1) % items.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (items.length) setActiveIndex((i) => (i - 1 + items.length) % items.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const item = items[activeIndex];
      if (item) activate(item);
    }
    // Escape is handled by useDialogA11y.
  };

  // Keep the active option visible while arrowing through a long list.
  React.useEffect(() => {
    if (!open) return;
    document
      .getElementById(`${baseId}-option-${activeIndex}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, baseId]);

  const renderOption = (item: PaletteItem, index: number) => {
    const active = index === activeIndex;
    const common = {
      id: optionId(index),
      role: "option" as const,
      "aria-selected": active,
      onClick: () => activate(item),
      onMouseMove: () => setActiveIndex(index),
    };
    if (item.kind === "nav") {
      const Icon = Icons[item.icon];
      return (
        <div
          key={`nav-${item.href}`}
          {...common}
          className={cn(
            "flex items-center gap-3 rounded-md px-3 py-2 text-sm cursor-pointer",
            active ? "bg-surface-2 text-cream" : "text-cream-muted",
          )}
        >
          <Icon className={cn("size-4 shrink-0", active ? "text-brass" : "text-cream-faint")} />
          <span className="flex-1 truncate">{item.label}</span>
          {active ? (
            <Icons.arrowRight aria-hidden className="size-3.5 text-cream-faint" />
          ) : null}
        </div>
      );
    }
    const p = item.product;
    return (
      <div
        key={`product-${p.url ?? `${p.sku}-${p.name}`}`}
        {...common}
        className={cn(
          "flex items-center gap-3 rounded-md px-3 py-2 text-sm cursor-pointer",
          active ? "bg-surface-2 text-cream" : "text-cream-muted",
        )}
      >
        <Icons.wine className={cn("size-4 shrink-0", active ? "text-brass" : "text-cream-faint")} />
        <span className="min-w-0 flex-1">
          <span className="block truncate">{p.name}</span>
          <span className="block truncate text-[11px] text-cream-faint">
            {[p.sku, p.brand_name].filter(Boolean).join(" · ") || "—"}
          </span>
        </span>
        <span className="shrink-0 text-xs text-brass mono-num">{formatPrice(p)}</span>
        {active ? (
          <Icons.external aria-hidden className="size-3.5 shrink-0 text-cream-faint" />
        ) : null}
      </div>
    );
  };

  return (
    <>
      {/* Input-like affordance on ≥sm screens… */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={`Търсене (${shortcutLabel})`}
        className={cn(
          "hidden sm:flex items-center gap-2 w-48 sm:w-52 md:w-64 lg:w-72",
          "rounded-md border border-line bg-surface/40 px-3 py-2 text-sm",
          "text-cream-faint hover:border-line-strong hover:text-cream-muted",
          "transition-colors cursor-pointer",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60",
        )}
      >
        <Icons.search aria-hidden className="size-4 shrink-0" />
        <span className="flex-1 text-left truncate">Търси…</span>
        <kbd className="rounded border border-line bg-ink px-1.5 py-0.5 text-[10px] tracking-wide">
          {shortcutLabel}
        </kbd>
      </button>
      {/* …and a compact icon button on phones. */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label="Търсене"
        className={cn(
          "sm:hidden inline-flex size-10 -m-0.5 items-center justify-center rounded-md",
          "text-cream-muted hover:text-cream hover:bg-surface-2 cursor-pointer",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60",
        )}
      >
        <Icons.search aria-hidden className="size-4" />
      </button>

      {/* Portal to <body>: the topbar has `backdrop-blur-lg`, which makes it the
          containing block for position:fixed, trapping this overlay inside the
          64px header. Rendering on <body> lets `fixed inset-0` fill the viewport. */}
      {open ? createPortal(
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm overflow-y-auto"
          onClick={close}
        >
          <div
            ref={panelRef}
            {...panelProps}
            onClick={(e) => e.stopPropagation()}
            className={cn(
              "mx-auto mt-[10vh] w-[calc(100%-2rem)] max-w-xl",
              "rounded-lg border border-line bg-ink-2 shadow-2xl",
              "flex max-h-[70dvh] flex-col overflow-hidden",
            )}
          >
            <h2 id={TITLE_ID} className="sr-only">
              Търсене
            </h2>
            <div className="relative border-b border-line">
              <Icons.search
                aria-hidden
                className="absolute left-4 top-1/2 -translate-y-1/2 size-4 text-cream-faint"
              />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                onKeyDown={onInputKeyDown}
                role="combobox"
                aria-expanded="true"
                aria-controls={listboxId}
                aria-activedescendant={activeItem ? optionId(activeIndex) : undefined}
                aria-autocomplete="list"
                aria-label="Търсене в панела и каталога"
                placeholder="Страница, продукт, SKU или бранд…"
                autoComplete="off"
                spellCheck={false}
                className={cn(
                  "w-full bg-transparent pl-11 pr-4 py-3.5 text-sm text-cream",
                  "placeholder:text-cream-faint focus:outline-none",
                )}
              />
            </div>

            <div
              id={listboxId}
              role="listbox"
              aria-label="Резултати от търсенето"
              className="flex-1 overflow-y-auto p-2"
            >
              {navItems.length > 0 ? (
                <div role="group" aria-labelledby={`${baseId}-group-nav`}>
                  <div
                    id={`${baseId}-group-nav`}
                    role="presentation"
                    className="px-3 pt-2 pb-1 text-[10px] uppercase tracking-[0.18em] text-cream-faint"
                  >
                    Навигация
                  </div>
                  {navItems.map((item, i) => renderOption(item, i))}
                </div>
              ) : null}

              {productSearchActive ? (
                <div role="group" aria-labelledby={`${baseId}-group-products`}>
                  <div
                    id={`${baseId}-group-products`}
                    role="presentation"
                    className="px-3 pt-3 pb-1 text-[10px] uppercase tracking-[0.18em] text-cream-faint"
                  >
                    Продукти
                  </div>
                  {searching ? (
                    <div className="flex items-center gap-2 px-3 py-2 text-sm text-cream-faint">
                      <Icons.loader aria-hidden className="size-4 animate-spin text-brass" />
                      Търсим…
                    </div>
                  ) : searchError ? (
                    <div
                      role="alert"
                      className="mx-1 rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-cream-muted"
                    >
                      {searchError}
                    </div>
                  ) : productItems.length === 0 ? (
                    <div className="px-3 py-2 text-sm text-cream-faint">
                      Няма съвпадения
                    </div>
                  ) : (
                    productItems.map((item, i) =>
                      renderOption(item, navItems.length + i),
                    )
                  )}
                </div>
              ) : (
                <p className="px-3 pt-3 pb-1 text-[11px] text-cream-faint">
                  Въведи поне 2 знака, за да потърсиш и в продуктите.
                </p>
              )}

              {trimmed && navItems.length === 0 && !productSearchActive ? (
                <div className="px-3 py-2 text-sm text-cream-faint">
                  Няма съвпадения
                </div>
              ) : null}
            </div>

            <div className="hidden sm:flex flex-wrap items-center gap-x-3 gap-y-1 sm:gap-4 border-t border-line px-4 py-2 text-[10px] sm:text-[11px] text-cream-faint">
              <span className="whitespace-nowrap">↑↓ — придвижване</span>
              <span className="whitespace-nowrap">
                {activeItem?.kind === "product"
                  ? "Enter — отвори в магазина"
                  : "Enter — отваряне"}
              </span>
              <span className="ml-auto whitespace-nowrap">Esc — затваряне</span>
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}
