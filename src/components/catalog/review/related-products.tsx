"use client";

/** „Свързани продукти“ in the product drawer: which products the new one is linked to. */
import * as React from "react";
import { cn } from "@/lib/cn";
import { Icons } from "@/components/ui/icons";
import { eur } from "@/lib/format";
import { ProductThumb } from "@/components/ui/product-thumb";
import type { ReviewRow } from "@/lib/sheet-review-store";
import { SectionLabel, FIELD_BASE } from "@/components/catalog/review/parts";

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
export function RelatedProducts({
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
