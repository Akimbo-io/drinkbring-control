# Catalog competitor price lookup — "Търси в уеб" broader search

**Date:** 2026-07-11
**Status:** Approved (design), ready for implementation plan
**Builds on:** PR #42 (`feat/catalog-competitor-price-search`) — the instant tracked-shop
lookup panel on `/catalog`.

---

## Problem

The `/catalog` competitor-price panel only searches `competitor_products_raw` — offers our
nightly scrapers pull from **8 tracked competitor shops**. Workers type any bottle, and most
bottles they type are **not stocked by those 8 shops**, so the panel returns nothing. They
want a way to find that bottle's price on the **wider Bulgarian web** — other alcohol shops
we don't track — without leaving the app.

Two asks, from the user:
1. A small note in the panel making the current scope explicit (it only covers the 8 shops).
2. A **broader search** that can **scrape web search results and the shop pages behind them**
   to find prices for bottles our tracked shops don't carry.

## Goal

Add an explicit **„Търси в уеб"** action to the panel. It web-searches the typed bottle,
opens the top result pages, extracts a price from each, and shows the finds as a **separate,
clearly-unverified „Още от уеб" section** below the trusted tracked-shop cards — best-effort
leads a worker can click through to verify. The fast tracked-shop search is unchanged.

---

## Scope decisions (confirmed with requester)

| Decision | Choice | Rationale |
|---|---|---|
| **Search source** | Scrape the open web (not Google Shopping) | Google restricts alcohol shopping ads and small BG shops don't feed Merchant Center; open-web scrape reaches the actual BG competitors and is what was asked for. |
| **Presentation** | Separate „Още от уеб" section, click-to-verify | Keeps the trusted, daily-verified grid clean and honest; web prices are lower-trust and arrive later. |
| **Trigger** | Explicit button, not live-as-you-type | A web scrape is ~10s and can cost money — cannot run per keystroke. |
| **Cost** | Free keyless-Bing by default; paid SerpAPI only if `SERPAPI_API_KEY` is set | Mirrors the existing `image-search.ts` tiering — zero new spend out of the box. |
| **Persistence** | Ephemeral — web results are **not** written to the DB | Keeps unverified scraped data out of `competitor_products_raw` (v1). |
| **Button prominence** | Always available once a query is typed; auto-nudged when the tracked search returns 0 | Most typed bottles won't be in the 8 shops. |

**Out of scope (v1):** saving discovered shops as new tracked competitors; credit metering
of web searches; JS-rendered price pages (headless browser); pagination beyond the first
result page.

---

## Architecture

```
Worker types "Macallan 12", hits „Търси в уеб"
        │
        ▼
GET /api/competitors/offers/web-search?q=Macallan%2012&volume=700   (auth-gated)
        │
   1. build query   normalize + cyrillic→latin (aliasFor);  phrase = `"<name>" цена`
        │
   2. web search     lib/web-search.ts:
        │              keyless Bing organic SERP  →  top ~10 {title,url,snippet}
        │              SerpAPI engine=google fallback (only if SERPAPI_API_KEY)
        │              force BG locale (mkt=bg-BG / gl=bg hl=bg)
        │
   3. fetch pages    scrape/common.mjs fetchHtml, in parallel, 5s each, cap ~10
        │
   4. extract        lib/price-extract.ts per page →
        │              JSON-LD Product/Offer  →  og:price:amount  →  parsePriceEur() heuristic
        │              also: name (JSON-LD/og:title/<title>), volumeMl (parseVolumeMl),
        │              image (og:image/JSON-LD), shop = hostname
        │
   5. filter         keep if: a real price + brand-token overlap with the query +
        │              plausible price (> 0, sane ceiling); DROP our own domain and the
        │              8 tracked-shop domains (the instant search already covers those)
        │
   6. rank/dedupe    dedupe by host+price; cheapest-first; cap ~8
        │
        ▼
{ ok, results: WebResult[], count, engine }
        │
        ▼
„Още от уеб" card section — each card: image, name, price, „непроверена · <domain>",
links out to the shop page.
```

### Components (isolation & responsibility)

**`src/lib/web-search.ts`** *(new)* — "given a text query, return organic web results".
- `webSearch(query: string): Promise<WebHit[]>` where `WebHit = { title, url, snippet }`.
- Keyless Bing organic SERP scrape (parse `<li class="b_algo">` blocks → title/href/snippet),
  reusing the consent-skip cookie + market-pinning approach proven in `image-search.ts`
  (`bingSearch`). Force BG market (`mkt=bg-BG`) so results skew to Bulgarian shops.
- SerpAPI `engine=google` (`gl=bg`, `hl=bg`) fallback, gated on `SERPAPI_API_KEY` (no key =
  skipped, no cost) — mirrors `serpApiImage`.
- Fail-soft: returns `[]` on any error. Depends on: `fetch`, env `SERPAPI_API_KEY`.

**`src/lib/price-extract.ts`** *(new)* — "given a shop page's HTML + URL, return a price/product or null".
- `extractOffer(html: string, url: string): ExtractedOffer | null` where
  `ExtractedOffer = { name, priceEur, volumeMl, image }`.
- Extraction order (first hit wins):
  1. **JSON-LD** `<script type="application/ld+json">` with `@type: Product` → `offers.price`
     + `offers.priceCurrency` (handles arrays and `@graph`). Most BG e-commerce emits this.
  2. **Open Graph / meta** `product:price:amount` + `product:price:currency`,
     `og:price:amount`, `itemprop="price"`.
  3. **Heuristic** `parsePriceEur()` on the visible text (already handles €/лв dual display,
     thousands separators) — last resort, lower confidence.
  - Currency → EUR via the same `BGN_PER_EUR` rule already in `parsePriceEur`.
  - name via JSON-LD `name` → `og:title` → `<title>`; `volumeMl` via `parseVolumeMl(name)`;
    image via `og:image` → JSON-LD `image`.
- Pure function (HTML in, data out) — unit-testable without network. Depends on:
  `parsePriceEur`, `parseVolumeMl` from `scrape/common.mjs`.

**`src/app/api/competitors/offers/web-search/route.ts`** *(new)* — orchestrator.
- `GET ?q=&volume=`, `runtime = "nodejs"`, `dynamic = "force-dynamic"`, `maxDuration = 30`.
- Auth-gated via `getAuthUser` / `unauthorized` (same as the instant search route).
- Reuses the instant route's `normTokens` / `stem` / `distinctiveTokens` for the relevance
  gate (extract them to a shared `lib/competitor-tokens.ts` so both routes import one copy).
- Excludes our own domain + the 8 tracked-shop domains (read the domain list from the shop
  adapters / a small constant so the web section shows only genuinely-new shops).
- Returns `{ ok, results, count, engine }`; on total search failure returns a friendly
  `message` (BG) and `ok: false`.

**`src/components/catalog/competitor-price-lookup.tsx`** *(extend)* —
- Scope note line under the input: `⚡ Мигновено търсене в 8-те следени магазина · за други
  сайтове натисни „Търси в уеб"`.
- „Търси в уеб" button (appears once ≥2 chars typed; visually nudged when the instant search
  returned 0). Own loading state (`Търсене в уеб…`), own `AbortController`, independent of the
  debounced instant search.
- „Още от уеб" section below the tracked cards: reuse `OfferCard`'s visual shell but render a
  `непроверена · <domain>` tag instead of the shop/freshness badges, always linking out.
  Empty state: `Нищо не намерихме в уеб за „<q>"`.

## Data shapes

```ts
// lib/web-search.ts
type WebHit = { title: string; url: string; snippet: string };

// lib/price-extract.ts
type ExtractedOffer = { name: string; priceEur: number | null; volumeMl: number | null; image: string | null };

// route response
type WebResult = {
  name: string;
  domain: string;        // e.g. "vinoteca.bg" — shown as the source
  url: string;
  priceEur: number | null;
  volumeMl: number | null;
  image: string | null;
};
```

## Error handling & resilience

- **Per-page failures are silent** — a page that 403s, times out, or has no extractable price
  is skipped; the section shows whatever resolved. One bad shop never kills the search.
- **Total search-engine failure** (Bing blocked + no SerpAPI key) → `ok:false` + BG message
  `Уеб търсенето е временно недостъпно. Опитай пак.`; the tracked-shop panel is unaffected.
- **Latency budget:** search ~2s + up to ~10 parallel page fetches at 5s each ≈ ~7-10s
  typical; `maxDuration = 30` is the hard ceiling. Fetches run concurrently, not serially.
- **Relevance gate is strict on purpose** — web search returns blogs/marketplaces/wrong
  bottles; requiring brand-token overlap **and** an extractable price drops most junk. Better
  to show 3 solid leads than 10 with noise.
- **Honest labeling** — every web card says `непроверена`, so a stale or mis-scraped price is
  understood as a lead to click, not a quoted fact.

## Testing / verification

1. `lib/price-extract.ts` unit check: feed saved HTML fixtures (a JSON-LD page, an OG-meta
   page, a heuristic-only page) → correct EUR price + volume; a no-price page → `null`.
2. Route smoke test via `scripts/dev-api.mjs` (CR-stripped `.env`, `MSYS_NO_PATHCONV=1`):
   `?q=<a bottle none of the 8 shops carry>` returns web results with domains outside the
   tracked set; `?q=<junk>` returns few/none, no crash.
3. Extend `scripts/_e2e-competitor-search.mjs`: type a bottle, click „Търси в уеб", assert the
   „Още от уеб" section populates with out-of-roster domains and each card links out.
4. `tsc --noEmit` + `eslint` clean on changed files; `/catalog` still SSRs; the instant search
   and its volume chips / suggestions are untouched.

## Risks / notes

- **JS-rendered price pages** (price injected client-side) yield no price to a plain fetch —
  skipped in v1 (no headless browser). Accept; most BG shops server-render the price + JSON-LD.
- **Keyless Bing organic** is more fragile than its image endpoint and Bing may degrade
  datacenter SERPs; the SerpAPI fallback is the reliability valve when a key is present.
- **Alcohol + search locale:** forcing `mkt=bg-BG` / `gl=bg` is what keeps results on BG shops
  rather than international retailers; verify during testing and tune the appended keyword
  (`цена` vs `купи` vs none) against real recall.
- **Shared token helpers:** extracting `normTokens`/`stem`/`distinctiveTokens` into
  `lib/competitor-tokens.ts` is a small, in-scope refactor (both routes need them); the instant
  route keeps identical behavior.
```
