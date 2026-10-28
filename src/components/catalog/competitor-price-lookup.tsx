"use client";

/**
 * Competitor price lookup — the catalog page's "search any bottle across every
 * competitor" panel. A worker types a name and gets a flat, cheapest-first list
 * of what the shops charge, even for products DrinkBring doesn't stock. An
 * autocomplete dropdown of matching product names lets them narrow. Talks to
 * GET /api/competitors/offers/search.
 *
 * Precise by default (client feedback, 28 Oct): only offers whose name holds
 * every word and number of the query are shown, exact-phrase matches first;
 * "quoted text" must appear as that phrase. The API also returns fuzzy
 * leftovers tagged match = "similar"; they stay hidden until the worker turns on
 * „Покажи и подобни“. Each card highlights the words that matched, so the
 * worker can see why an offer is listed (src/lib/competitor-offer-match.ts).
 * Unrelated to the in-stage filter inside CatalogTable.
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
import { productInitials, productTint } from "@/lib/product-thumb";
import { eur } from "@/lib/format";
import {
  highlightName,
  parseOfferQuery,
  type OfferMatchTier,
  type OfferQuery,
} from "@/lib/competitor-offer-match";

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
  /** "exact" phrase, all "words" (any order) or fuzzy "similar". */
  match: OfferMatchTier;
};

type WebResult = {
  name: string;
  domain: string;
  url: string;
  priceEur: number | null;
  volumeMl: number | null;
  image: string | null;
};

const MIN_CHARS = 2;
const DEBOUNCE_MS = 250;
/** Volumes ≥ this are "standard retail" (0.5–1.75 л); below it are miniatures. */
const STANDARD_FLOOR_ML = 500;
const MAX_SUGGESTIONS = 7;

/** 700 → "0,7 л", 1000 → "1 л", 1750 → "1,75 л", 50 → "50 мл". */
function volumeLabel(ml: number | null): string | null {
  if (!ml || ml <= 0) return null;
  if (ml < STANDARD_FLOOR_ML) return `${ml} мл`;
  const liters = ml / 1000;
  const text =
    liters >= 1
      ? String(liters)
      : liters.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  return `${text.replace(".", ",")} л`;
}

/** The volume tab to preselect: the most common standard size, so a search
 *  lands on an apples-to-apples 0.7 л comparison instead of 50 ml miniatures. */
function defaultVolume(list: Offer[]): number | "all" {
  const counts = new Map<number, number>();
  for (const o of list) {
    if (o.volumeMl && o.volumeMl >= STANDARD_FLOOR_ML) {
      counts.set(o.volumeMl, (counts.get(o.volumeMl) ?? 0) + 1);
    }
  }
  let best: number | "all" = "all";
  let bestN = -1;
  for (const [vol, n] of counts) {
    if (n > bestN || (n === bestN && vol < (best as number))) {
      best = vol;
      bestN = n;
    }
  }
  return best;
}

/** "проверено днес" / "…вчера" / "…преди N д" from the scrape timestamp. */
function freshness(iso: string | null): string | null {
  if (!iso) return null;
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "проверено днес";
  if (days === 1) return "проверено вчера";
  return `проверено преди ${days} д`;
}

/** Words dropped from a suggestion: category nouns, packaging, age descriptors,
 *  "the". Matched per-token (case-insensitive), NOT via regex \b — JS word
 *  boundaries don't fire around cyrillic, so "\bконяк\b" would never match. */
const CLEAN_DROP = new Set([
  "уиски", "whisky", "whiskey", "джин", "gin", "водка", "vodka", "ром", "rum",
  "бренди", "brandy", "коняк", "cognac", "ликьор", "liqueur", "текила", "tequila",
  "вино", "wine", "бира", "beer", "спиртна", "напитка", "the", "с", "кутия",
  "box", "gift", "подаръчна", "мини", "mini", "miniature", "pvc", "бутилка",
  "years", "year", "old", "г", "год",
]);

function latinCount(s: string): number {
  return (s.match(/[a-z]/gi) ?? []).length;
}

/** Turn a messy competitor offer name into a tidy suggestion: prefer the Latin
 *  half of a "cyrillic / latin" name, strip volume + ABV, drop category /
 *  packaging tokens, and fold age suffixes ("12YO"/"12г" → "12") so "12 Years
 *  Old" and "12YO" dedupe. Best-effort — competitor names are inconsistent. */
function cleanName(raw: string): string {
  const s = raw.includes("/")
    ? raw.split("/").reduce((best, p) => (latinCount(p) > latinCount(best) ? p : best))
    : raw;
  return s
    // volumes ("50ml", "0,7 л") and ABV ("40%"); no \b so cyrillic units work.
    .replace(/\d+([.,]\d+)?\s*(?:ml|мл|l|л|cl|kl)(?![a-zа-я])/gi, " ")
    .replace(/\d+([.,]\d+)?\s*%/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/[.,]+$/, "").replace(/^(\d+)(?:yo|г|год)$/i, "$1"))
    .filter((t) => t && !CLEAN_DROP.has(t.toLowerCase()))
    .join(" ")
    .trim();
}

/** Distinct, cleaned product-name suggestions from the current result set,
 *  most-listed first (popular products lead). */
function buildSuggestions(offers: Offer[]): string[] {
  const seen = new Map<string, { name: string; count: number }>();
  for (const o of offers) {
    const c = cleanName(o.name);
    if (c.length < 3) continue;
    const k = c.toLowerCase();
    const e = seen.get(k);
    if (e) e.count += 1;
    else seen.set(k, { name: c, count: 1 });
  }
  return [...seen.values()]
    .sort((a, b) => b.count - a.count || a.name.length - b.name.length)
    .slice(0, MAX_SUGGESTIONS)
    .map((e) => e.name);
}

/** A volume filter pill above the results (e.g. "0,7 л 12"). */
function VolChip({
  label,
  count,
  active,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition ${
        active
          ? "border-brass bg-brass/10 text-cream"
          : "border-line bg-surface-2 text-cream-muted hover:border-cream-faint"
      }`}
    >
      {label}
      <span className="tabular-nums text-cream-faint">{count}</span>
    </button>
  );
}

/** Product photo for a card: the real image on white (bottles are shot on
 *  white), falling back to a colored initials chip. Taller than the old list
 *  thumbnail so the bottle is actually legible. */
function CardImage({ name, image }: { name: string; image: string | null }) {
  const [failed, setFailed] = React.useState(false);
  return (
    <div className="flex h-40 items-center justify-center overflow-hidden border-b border-line bg-white p-3">
      {image && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={image}
          alt=""
          aria-hidden
          loading="lazy"
          onError={() => setFailed(true)}
          className="max-h-full max-w-full object-contain"
        />
      ) : (
        <span
          aria-hidden
          style={{ background: productTint(name) }}
          className="grid size-16 place-items-center rounded-lg text-lg font-semibold text-white"
        >
          {productInitials(name)}
        </span>
      )}
    </div>
  );
}

/** One competitor offer as a card: big image, prominent price, shop, volume and
 *  stock. The whole card links to the competitor's product page. */
function OfferCard({
  offer,
  cheapest,
  query,
}: {
  offer: Offer;
  cheapest: boolean;
  query: OfferQuery | null;
}) {
  const vol = volumeLabel(offer.volumeMl);
  const segments = highlightName(offer.name, query);
  const fresh = freshness(offer.scrapedAt);
  const cls = `group flex flex-col overflow-hidden rounded-xl border bg-surface transition ${
    cheapest ? "border-brass" : "border-line hover:border-cream-faint"
  }`;
  const body = (
    <>
      <CardImage name={offer.name} image={offer.image} />
      <div className="flex flex-1 flex-col gap-2 p-3">
        {/* The competitor's own product name, matched words marked, so the
            worker sees why this offer is listed. */}
        <p
          title={offer.name}
          className="line-clamp-3 min-h-[2.4em] text-[13px] font-medium leading-snug text-cream-muted"
        >
          {segments.map((seg, i) =>
            seg.hit ? (
              <mark key={i} className="rounded-[3px] bg-brass/15 px-0.5 text-cream">
                {seg.text}
              </mark>
            ) : (
              <span key={i}>{seg.text}</span>
            ),
          )}
        </p>
        <div className="mt-auto flex items-end justify-between gap-2">
          <div className="min-w-0">
            <div className="text-lg font-semibold text-cream tabular-nums">
              {eur(offer.priceEur)}
            </div>
            <div className="flex flex-wrap gap-x-2">
              {cheapest ? (
                <span className="text-[10px] font-medium uppercase tracking-wide text-brass">
                  най-ниска
                </span>
              ) : null}
              {offer.match === "exact" ? (
                <span className="text-[10px] font-medium uppercase tracking-wide text-success">
                  точно
                </span>
              ) : offer.match === "similar" ? (
                <span className="text-[10px] font-medium uppercase tracking-wide text-warning">
                  подобно
                </span>
              ) : null}
            </div>
          </div>
          {offer.inStock ? (
            <span className="shrink-0 text-[11px] text-success">✓ склад</span>
          ) : (
            <span className="shrink-0 text-[11px] text-warning">изчерпан</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-cream-faint">
          <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-2 px-2 py-0.5 text-cream-muted">
            <Icons.bag className="size-3" aria-hidden />
            <span className="max-w-[8rem] truncate">{offer.shopName}</span>
          </span>
          {vol ? <span className="tabular-nums">{vol}</span> : null}
          {offer.url ? (
            <span className="ml-auto inline-flex items-center gap-0.5 text-brass group-hover:underline">
              Виж <Icons.external className="size-3" aria-hidden />
            </span>
          ) : null}
        </div>
        {fresh ? (
          <span className="text-[10px] text-cream-faint/70">{fresh}</span>
        ) : null}
      </div>
    </>
  );
  return offer.url ? (
    <a href={offer.url} target="_blank" rel="noopener noreferrer" className={cls}>
      {body}
    </a>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** One web-scraped lead as a card: same shell as OfferCard but flagged
 *  "непроверена" with the source domain, and always links out to the shop. */
function WebCard({ result }: { result: WebResult }) {
  const vol = volumeLabel(result.volumeMl);
  return (
    <a
      href={result.url}
      target="_blank"
      rel="noopener noreferrer"
      className="group flex flex-col overflow-hidden rounded-xl border border-line bg-surface transition hover:border-cream-faint"
    >
      <CardImage name={result.name || result.domain} image={result.image} />
      <div className="flex flex-1 flex-col gap-2 p-3">
        <p className="line-clamp-2 min-h-[2.4em] text-[13px] font-medium leading-snug text-cream">
          {result.name || result.domain}
        </p>
        <div className="mt-auto flex items-end justify-between gap-2">
          <div className="text-lg font-semibold text-cream tabular-nums">
            {eur(result.priceEur)}
          </div>
          {vol ? (
            <span className="text-[11px] text-cream-faint tabular-nums">{vol}</span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
          <span className="inline-flex items-center rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-warning">
            непроверена
          </span>
          <span className="max-w-[9rem] truncate text-cream-faint">{result.domain}</span>
          <span className="ml-auto inline-flex items-center gap-0.5 text-brass group-hover:underline">
            Виж <Icons.external className="size-3" aria-hidden />
          </span>
        </div>
      </div>
    </a>
  );
}

export function CompetitorPriceLookup() {
  const [query, setQuery] = React.useState("");
  const [offers, setOffers] = React.useState<Offer[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState(false);
  // The term whose results are currently shown (null = nothing searched yet).
  const [searched, setSearched] = React.useState<string | null>(null);
  // Active volume tab (a specific size or "all"); reselected per result set.
  const [activeVol, setActiveVol] = React.useState<number | "all">("all");
  // Also list fuzzy "similar" offers (off = only offers holding every word).
  const [showSimilar, setShowSimilar] = React.useState(false);
  // Autocomplete dropdown open state + keyboard-highlighted row (-1 = none).
  const [suggestOpen, setSuggestOpen] = React.useState(false);
  const [activeSuggest, setActiveSuggest] = React.useState(-1);
  const abortRef = React.useRef<AbortController | null>(null);
  const webAbortRef = React.useRef<AbortController | null>(null);
  const [webResults, setWebResults] = React.useState<WebResult[]>([]);
  const [webLoading, setWebLoading] = React.useState(false);
  const [webError, setWebError] = React.useState<string | null>(null);
  // The term whose web results are shown (null = web search not run for this term).
  const [webSearchedTerm, setWebSearchedTerm] = React.useState<string | null>(null);

  const reset = React.useCallback(() => {
    abortRef.current?.abort();
    setOffers([]);
    setLoading(false);
    setError(false);
    setSearched(null);
    setActiveVol("all");
    webAbortRef.current?.abort();
    setWebResults([]);
    setWebLoading(false);
    setWebError(null);
    setWebSearchedTerm(null);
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
      // A fresh tracked-shop search supersedes any prior web lookup for another term.
      webAbortRef.current?.abort();
      setWebResults([]);
      setWebLoading(false);
      setWebError(null);
      setWebSearchedTerm(null);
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
        const list = json.offers ?? [];
        const precise = list.filter((o) => o.match !== "similar");
        setOffers(list);
        setSearched(term);
        setActiveVol(defaultVolume(precise.length ? precise : list));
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

  const runWebSearch = React.useCallback(async () => {
    const term = (searched ?? query).trim();
    if (term.length < MIN_CHARS) return;
    webAbortRef.current?.abort();
    const ctrl = new AbortController();
    webAbortRef.current = ctrl;
    setWebLoading(true);
    setWebError(null);
    setSuggestOpen(false);
    try {
      const res = await fetch(
        `/api/competitors/offers/web-search?q=${encodeURIComponent(term)}`,
        { signal: ctrl.signal },
      );
      const json = (await res.json()) as {
        ok: boolean;
        results?: WebResult[];
        message?: string;
      };
      if (ctrl.signal.aborted) return;
      if (!res.ok || !json.ok) {
        setWebError(json.message ?? "Уеб търсенето се провали. Опитай пак.");
        setWebResults([]);
      } else {
        setWebResults(json.results ?? []);
      }
      setWebSearchedTerm(term);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setWebError("Уеб търсенето се провали. Опитай пак.");
      setWebResults([]);
      setWebSearchedTerm(term);
    } finally {
      if (!ctrl.signal.aborted) setWebLoading(false);
    }
  }, [searched, query]);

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

  // What the worker sees: precise matches, plus fuzzy ones when the toggle is on.
  const precise = React.useMemo(
    () => offers.filter((o) => o.match !== "similar"),
    [offers],
  );
  const visible = showSimilar ? offers : precise;
  const similarCount = offers.length - precise.length;
  const parsedQuery = React.useMemo(
    () => (searched ? parseOfferQuery(searched) : null),
    [searched],
  );

  const suggestions = React.useMemo(() => buildSuggestions(visible), [visible]);
  const showSuggest =
    suggestOpen && query.trim().length >= MIN_CHARS && suggestions.length > 0;

  const selectSuggestion = React.useCallback((s: string) => {
    setQuery(s); // the debounced effect re-runs the search, narrowing results
    setSuggestOpen(false);
    setActiveSuggest(-1);
  }, []);

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!showSuggest) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveSuggest((i) => Math.min(i + 1, suggestions.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveSuggest((i) => Math.max(i - 1, -1));
    } else if (e.key === "Enter" && activeSuggest >= 0) {
      e.preventDefault();
      selectSuggestion(suggestions[activeSuggest]);
    } else if (e.key === "Escape") {
      setSuggestOpen(false);
      setActiveSuggest(-1);
    }
  };

  const volCounts = React.useMemo(() => {
    const m = new Map<number, number>();
    for (const o of visible) {
      if (o.volumeMl) m.set(o.volumeMl, (m.get(o.volumeMl) ?? 0) + 1);
    }
    return m;
  }, [visible]);

  // Chip order: standard sizes (by count, then ascending), then miniatures
  // (largest first). Rendered only when there's more than one size to pick.
  const volChips = React.useMemo(() => {
    const entries = [...volCounts.entries()];
    const std = entries
      .filter(([v]) => v >= STANDARD_FLOOR_ML)
      .sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const mini = entries
      .filter(([v]) => v < STANDARD_FLOOR_ML)
      .sort((a, b) => b[0] - a[0]);
    return [...std, ...mini];
  }, [volCounts]);

  // A size tab with no offers left (e.g. after hiding similar ones) falls back to "all".
  const vol = activeVol !== "all" && volCounts.has(activeVol) ? activeVol : "all";
  const shown = React.useMemo(
    () => (vol === "all" ? visible : visible.filter((o) => o.volumeMl === vol)),
    [visible, vol],
  );

  const prices = shown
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
            да я нямаме в каталога. Показваме само оферти, в които има всяка дума
            и число от търсенето.
          </CardDescription>
        </div>
        <Icons.search className="size-5 text-brass" />
      </CardHeader>

      <CardContent className="space-y-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSuggestOpen(false);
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
              onChange={(e) => {
                setQuery(e.target.value);
                setSuggestOpen(true);
                setActiveSuggest(-1);
              }}
              onFocus={() => setSuggestOpen(true)}
              onBlur={() => setSuggestOpen(false)}
              onKeyDown={onInputKeyDown}
              role="combobox"
              aria-expanded={showSuggest}
              aria-controls="competitor-suggest-list"
              aria-activedescendant={
                activeSuggest >= 0 ? `competitor-suggest-${activeSuggest}` : undefined
              }
              aria-autocomplete="list"
              aria-label="Търси напитка при конкурентите"
              placeholder="Търси напитка… напр. Macallan 12"
              className="h-11 w-full rounded-[9px] border border-line bg-surface-2 pl-9 pr-3 text-[13px] text-cream placeholder:text-cream-faint focus:border-brass focus:outline-none"
            />

            {showSuggest ? (
              <ul
                id="competitor-suggest-list"
                role="listbox"
                className="absolute left-0 right-0 top-full z-20 mt-1 max-h-72 overflow-auto rounded-[9px] border border-line bg-surface shadow-lg"
              >
                {suggestions.map((s, i) => (
                  <li
                    key={s}
                    id={`competitor-suggest-${i}`}
                    role="option"
                    aria-selected={i === activeSuggest}
                    // preventDefault on mousedown so the click lands before blur
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => selectSuggestion(s)}
                    onMouseEnter={() => setActiveSuggest(i)}
                    className={`flex cursor-pointer items-center gap-2 px-3 py-2 text-[13px] ${
                      i === activeSuggest
                        ? "bg-brass/10 text-cream"
                        : "text-cream-muted"
                    }`}
                  >
                    <Icons.search className="size-3.5 shrink-0 text-cream-faint" aria-hidden />
                    <span className="truncate">{s}</span>
                  </li>
                ))}
              </ul>
            ) : null}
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

        <div className="space-y-1 text-[11px] text-cream-faint">
          <p>
            Сложи името в кавички за точно съвпадение, напр.{" "}
            <span className="whitespace-nowrap rounded-[4px] border border-line bg-surface-2 px-1 font-mono text-cream-muted">
              &quot;Chivas Regal 12&quot;
            </span>
          </p>
          <p>
            Мигновено търсене в 8-те следени магазина. За други сайтове натисни
            „Търси в уеб“.
          </p>
        </div>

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

          {/* Only fuzzy "similar" offers came back, and they are hidden */}
          {!loading && !error && searched != null && offers.length > 0 && visible.length === 0 ? (
            <p className="py-3 text-xs text-cream-faint">
              Няма оферти, в които да има всички думи от „{searched}“. Провери
              изписването или включи „Покажи и подобни“.
            </p>
          ) : null}

          {/* Similar-offers switch: only when the API found fuzzy leftovers */}
          {searched != null && !error && similarCount > 0 ? (
            <div className="mb-2 flex items-center gap-2.5">
              <button
                type="button"
                role="switch"
                aria-checked={showSimilar}
                aria-labelledby="competitor-similar-label"
                onClick={() => setShowSimilar((v) => !v)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors before:absolute before:-inset-2.5 before:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60 ${
                  showSimilar ? "border-brass bg-brass/80" : "border-line-strong bg-surface-2"
                }`}
              >
                <span
                  className={`inline-block size-5 rounded-full bg-cream shadow transition-transform ${
                    showSimilar ? "translate-x-5" : "translate-x-0.5"
                  }`}
                />
              </button>
              <span
                id="competitor-similar-label"
                className="cursor-pointer select-none text-[12px] text-cream-muted"
                onClick={() => setShowSimilar((v) => !v)}
              >
                Покажи и подобни{" "}
                <span className="tabular-nums text-cream-faint">({similarCount})</span>
              </span>
            </div>
          ) : null}

          {/* Results */}
          {visible.length > 0 ? (
            <div className="space-y-2">
              {volChips.length > 1 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <VolChip
                    label="Всички"
                    count={visible.length}
                    active={vol === "all"}
                    onClick={() => setActiveVol("all")}
                  />
                  {volChips.map(([v, n]) => (
                    <VolChip
                      key={v}
                      label={volumeLabel(v) ?? String(v)}
                      count={n}
                      active={vol === v}
                      onClick={() => setActiveVol(v)}
                    />
                  ))}
                </div>
              ) : null}
              <p className="text-[11px] text-cream-faint">
                {shown.length} {shown.length === 1 ? "оферта" : "оферти"}
                {lowest != null ? (
                  <>
                    {" · най-ниска цена "}
                    <span className="text-cream-muted tabular-nums">
                      {eur(lowest)}
                    </span>
                  </>
                ) : null}
              </p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                {shown.map((o) => (
                  <OfferCard
                    key={o.id}
                    offer={o}
                    cheapest={o.priceEur != null && o.priceEur === lowest}
                    query={parsedQuery}
                  />
                ))}
              </div>
            </div>
          ) : null}

          {/* Broader web search, available once a tracked search has run */}
          {searched != null && !loading ? (
            <div className="mt-4 space-y-3 border-t border-line pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-cream-faint">
                  {error
                    ? "Търси директно в целия уеб."
                    : visible.length === 0
                      ? "Няма в следените магазини. Провери цената в целия уеб."
                      : "Търси същата напитка и в други сайтове извън следените магазини."}
                </p>
                <button
                  type="button"
                  onClick={runWebSearch}
                  disabled={webLoading || query.trim().length < MIN_CHARS}
                  className={`inline-flex min-h-9 items-center gap-2 rounded-[9px] border px-3 text-[12px] font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
                    visible.length === 0
                      ? "border-brass bg-brass/10 text-cream hover:bg-brass/20"
                      : "border-line-strong bg-surface-2 text-cream-muted hover:border-cream-faint"
                  }`}
                >
                  {webLoading ? (
                    <Icons.loader className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <Icons.search className="size-4" aria-hidden />
                  )}
                  Търси в уеб
                </button>
              </div>

              {webLoading ? (
                <div className="flex items-center gap-2 py-2 text-xs text-cream-faint">
                  <Icons.loader className="size-4 animate-spin" aria-hidden />
                  Търсене в уеб… отваряме страниците на магазините.
                </div>
              ) : null}

              {webError && !webLoading ? (
                <p className="text-xs text-warning">{webError}</p>
              ) : null}

              {!webLoading &&
              !webError &&
              webSearchedTerm != null &&
              webResults.length === 0 ? (
                <p className="text-xs text-cream-faint">
                  Нищо не намерихме в уеб за „{webSearchedTerm}“.
                </p>
              ) : null}

              {webResults.length > 0 ? (
                <div className="space-y-2">
                  <div>
                    <h3 className="text-sm font-medium text-cream">Още от уеб</h3>
                    <p className="text-[11px] text-cream-faint">
                      Непроверени оферти от други сайтове. Натисни, за да отвориш
                      магазина и провериш цената.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                    {webResults.map((r) => (
                      <WebCard key={r.url} result={r} />
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
