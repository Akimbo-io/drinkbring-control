"use client";

/**
 * Competitor price lookup — the catalog page's "search any bottle across every
 * competitor" panel. A worker types a name and gets a flat, cheapest-first list
 * of what the shops charge, even for products DrinkBring doesn't stock. Talks to
 * GET /api/competitors/offers/search. This is unrelated to the in-stage filter
 * inside CatalogTable, which only re-orders the rows already loaded on screen.
 */
import * as React from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Icons } from "@/components/ui/icons";
import { ProductThumb } from "@/components/ui/product-thumb";
import { eur } from "@/lib/format";

type Offer = {
  id: number;
  name: string;
  shopId: string;
  shopName: string;
  priceEur: number | null;
  volumeMl: number | null;
  inStock: boolean;
  url: string | null;
  image: string | null;
  scrapedAt: string | null;
};

const MIN_CHARS = 2;
const DEBOUNCE_MS = 350;

/** 700 → "0,7 л", 1000 → "1 л", 1750 → "1,75 л", 50 → "0,05 л". */
function volumeLabel(ml: number | null): string | null {
  if (!ml || ml <= 0) return null;
  const liters = ml / 1000;
  const text =
    liters >= 1
      ? String(liters)
      : liters.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  return `${text.replace(".", ",")} л`;
}

/** "проверено днес" / "…вчера" / "…преди N д" from the scrape timestamp. */
function freshness(iso: string | null): string | null {
  if (!iso) return null;
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "проверено днес";
  if (days === 1) return "проверено вчера";
  return `проверено преди ${days} д`;
}

export function CompetitorPriceLookup() {
  const [query, setQuery] = React.useState("");
  const [offers, setOffers] = React.useState<Offer[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState(false);
  // The term whose results are currently shown (null = nothing searched yet).
  const [searched, setSearched] = React.useState<string | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);

  const reset = React.useCallback(() => {
    abortRef.current?.abort();
    setOffers([]);
    setLoading(false);
    setError(false);
    setSearched(null);
  }, []);

  const runSearch = React.useCallback(
    async (raw: string) => {
      const term = raw.trim();
      if (term.length < MIN_CHARS) {
        reset();
        return;
      }
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setLoading(true);
      setError(false);
      try {
        const res = await fetch(
          `/api/competitors/offers/search?q=${encodeURIComponent(term)}`,
          { signal: ctrl.signal },
        );
        if (!res.ok) throw new Error(String(res.status));
        const json = (await res.json()) as { ok: boolean; offers: Offer[] };
        if (ctrl.signal.aborted) return;
        setOffers(json.offers ?? []);
        setSearched(term);
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setError(true);
        setOffers([]);
        setSearched(term);
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    },
    [reset],
  );

  // Debounced search as the worker types; submit (Enter / button) fires now.
  // The decision runs inside the timeout (a callback, not the effect body) so
  // clearing a short query never calls setState synchronously during the effect.
  React.useEffect(() => {
    const term = query.trim();
    const id = setTimeout(() => {
      if (term.length < MIN_CHARS) reset();
      else runSearch(term);
    }, DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [query, runSearch, reset]);

  const prices = offers
    .map((o) => o.priceEur)
    .filter((p): p is number => p != null);
  const lowest = prices.length ? Math.min(...prices) : null;

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Провери цени при конкуренти</CardTitle>
          <CardDescription>
            Търси всяка напитка и виж на каква цена я продават конкурентите, дори
            да я нямаме в каталога.
          </CardDescription>
        </div>
        <Icons.search className="size-5 text-brass" />
      </CardHeader>

      <CardContent className="space-y-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            runSearch(query);
          }}
          className="flex flex-wrap items-center gap-2"
          role="search"
        >
          <div className="relative min-w-[220px] flex-1">
            <Icons.search
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cream-faint"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Търси напитка при конкурентите"
              placeholder="Търси напитка… напр. Macallan 12"
              className="h-11 w-full rounded-[9px] border border-line bg-surface-2 pl-9 pr-3 text-[13px] text-cream placeholder:text-cream-faint focus:border-brass focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={query.trim().length < MIN_CHARS}
            className="inline-flex min-h-11 items-center gap-2 rounded-[9px] border border-line-strong bg-surface-2 px-4 text-[13px] font-medium text-cream-muted hover:border-cream-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? (
              <Icons.loader className="size-4 animate-spin" />
            ) : (
              <Icons.search className="size-4" />
            )}
            Търси
          </button>
        </form>

        <div aria-live="polite">
          {/* Idle — nothing typed yet */}
          {searched == null && !loading ? (
            <p className="text-xs text-cream-faint">
              Въведи име на напитка, за да видиш цените ѝ при всички конкуренти.
            </p>
          ) : null}

          {/* Loading (first search — no prior results on screen) */}
          {loading && offers.length === 0 ? (
            <div className="flex items-center gap-2 py-4 text-xs text-cream-faint">
              <Icons.loader className="size-4 animate-spin" />
              Търсене…
            </div>
          ) : null}

          {/* Error */}
          {error && !loading ? (
            <p className="py-3 text-xs text-warning">
              Възникна грешка. Опитай пак.
            </p>
          ) : null}

          {/* Empty result */}
          {!loading && !error && searched != null && offers.length === 0 ? (
            <p className="py-3 text-xs text-cream-faint">
              Няма намерени оферти за „{searched}“. Провери изписването или опитай
              само марката.
            </p>
          ) : null}

          {/* Results */}
          {offers.length > 0 ? (
            <div className="space-y-2">
              <p className="text-[11px] text-cream-faint">
                {offers.length} {offers.length === 1 ? "оферта" : "оферти"}
                {lowest != null ? (
                  <>
                    {" · най-ниска цена "}
                    <span className="text-cream-muted tabular-nums">
                      {eur(lowest)}
                    </span>
                  </>
                ) : null}
              </p>
              <ul className="divide-y divide-line/60 overflow-hidden rounded-lg border border-line">
                {offers.map((o) => {
                  const vol = volumeLabel(o.volumeMl);
                  const fresh = freshness(o.scrapedAt);
                  return (
                    <li
                      key={o.id}
                      className="flex items-center gap-3 px-3 py-2.5"
                    >
                      <ProductThumb name={o.name} image={o.image} size={40} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-medium text-cream">
                          {o.name}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-cream-faint">
                          <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-2 px-2 py-0.5 text-cream-muted">
                            <Icons.bag className="size-3" aria-hidden />
                            {o.shopName}
                          </span>
                          {vol ? <span className="tabular-nums">{vol}</span> : null}
                          {o.inStock ? (
                            <span className="text-success">✓ склад</span>
                          ) : (
                            <span className="text-warning">изчерпан</span>
                          )}
                          {fresh ? (
                            <span className="text-cream-faint/70">· {fresh}</span>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className="text-sm font-semibold text-cream tabular-nums">
                          {eur(o.priceEur)}
                        </span>
                        {o.url ? (
                          <a
                            href={o.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-brass hover:underline"
                          >
                            Виж
                            <Icons.external className="size-3" aria-hidden />
                          </a>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
