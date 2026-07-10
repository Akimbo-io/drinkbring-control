# Exclude out-of-stock competitor offers from the price comparison

**Date:** 2026-07-10
**Status:** Design, awaiting review
**Area:** `/competitors` (competitor price monitoring)

## Problem

On `/competitors` a competitor can show up as the lowest price, but clicking
through to their product page reveals the item is out of stock. That offer
should not count toward the comparison.

### Root cause (data-verified 2026-07-10)

This is **not** a stale-data problem. `competitor_prices_latest` already has a
7-day freshness window (`db/026`), and the live data confirms freshness: every
active shop refreshed today, and only 13 of 753 "lowest" offers are 3+ days old
(zero beyond 14 days). Products that a shop *delists* drop out of the view
within 7 days on their own.

The real cause: **three shops keep out-of-stock bottles in their category
listing, still showing a price.** The scraper reads that price off the listing
every night and records it as a live offer, so an unavailable competitor can win
the comparison.

Probe of the live listings (multiple category pages each, verified per-card with
cheerio, 2026-07-10):

| Shop | Platform | Lists OOS with a price? | Signal on the listing (verified) |
|------|----------|-------------------------|----------------------------------|
| drinkstrade | WooCommerce (Woodmart) | Yes | card class `outofstock`; child `<p class="wd-product-stock ... out-of-stock">Изчерпан</p>` |
| avanti | WooCommerce Store API | Yes (3/100) | `is_in_stock: false` in the product JSON |
| partydrinks | custom (OpenCart-ish) | Yes (18/240) | card contains `<div class="image out-of-stock-image">` |
| didico | OpenCart | No (verified) | 689/689 cards had a live cart button; earlier "изчерпан"/`outofstock` hits were a hidden "notify me" popover template + CSS, not per-card state → self-excludes |
| sid | Magento | No marker found | Magento hides OOS from listings (self-excludes) |
| whiskeybrands | Drupal Commerce | No marker found | listing omits OOS (self-excludes) |
| nokov | custom Bootstrap | No marker found | no listing OOS marker (self-excludes) |

The four shops with no usable per-card marker (didico, sid, whiskeybrands, nokov)
do not surface out-of-stock items in a detectable way, so they already exclude
themselves. Only the three that list OOS items with a price need work.

## Goal

An out-of-stock competitor offer is treated as if it was not observed that day:
dropped from the lowest price, market average/max, our rank, price suggestions,
and the outlier review strip. If a product's only competitor offer is out of
stock, that product simply drops out of the comparison until it is back in stock.

Chosen UX (2026-07-10): **exclude silently.** No "изчерпан" badge or note on the
row. Matches the request ("don't count it") with no added UI.

### Non-goals

- Fetching each competitor product page to check stock (too expensive for the
  200s cron budget). Detection happens on the category listing / API we already
  fetch.
- Detecting OOS on didico / sid / whiskeybrands / nokov (they do not list OOS
  items in a detectable way, so there is nothing to detect).
- Changing the 7-day freshness window or the delisted-product behaviour, which
  already works.

## Design principle: fail-open

Detection defaults to **in-stock**. `in_stock` is only ever set to `false` when a
positive out-of-stock signal is found. If a shop changes its markup and the
signal disappears, offers revert to counting as in-stock (today's behaviour), and
we never hide a real offer by accident. A missing/unknown flag is treated as
in-stock everywhere on the read side.

## Data flow and touchpoints

Current pipeline (unchanged shape):

```
adapter.listProducts()  ->  competitor_products_raw  ->  matcher  ->  competitor_prices
                                                                         -> competitor_prices_latest (view)
                                                                              -> competitors.ts (read) -> /competitors
```

We thread a single boolean, `in_stock`, along this path.

### 1. Data model (`db/049_competitor_in_stock.sql`)

- `competitor_products_raw`: add `in_stock boolean not null default true`.
- `competitor_prices`: add `in_stock boolean not null default true`.
- `competitor_products_raw_upsert(jsonb)`: insert `in_stock` from
  `coalesce((r->>'in_stock')::boolean, true)`; on conflict
  `in_stock = excluded.in_stock` (an item flipping in/out of stock must update).
- `competitor_prices_record(jsonb)`: same insert + on-conflict update.
- `competitor_prices_latest` view: add `in_stock` to the select list (keep the
  existing 7-day window and `distinct on (product_id, shop_id) ... order by
  scrape_date desc`, so today's stock state wins).

Existing rows backfill to `in_stock = true` via the default; the next nightly
scrape flags the OOS ones. Migration is additive and safe to apply live.

### 2. Detection in the three adapters

Adapters live in two copies; the per-shop adapters are **separate** copies, so
edit both `src/lib/scrape/<shop>.mjs` (prod cron) and `scripts/scrape/<shop>.mjs`
(CLI). Each adapter's row gains `in_stock: true | false`. OOS rows are still
**yielded with their price** (not skipped) so the matcher records the OOS state
on today's snapshot; skipping would instead leave yesterday's in-stock row as the
"latest" and fail to exclude it.

Verified selectors (2026-07-10):

- **avanti** (`avanti.mjs`): `in_stock = p.is_in_stock !== false`. `toRow`
  currently returns OOS products anyway (they carry a price); just tag them.
- **drinkstrade** (`drinkstrade.mjs`): out of stock when the `.wd-product` card
  has class `outofstock` OR contains a `.out-of-stock` node (the
  `.wd-product-stock` line reads "Изчерпан"). Use
  `in_stock = !$card.hasClass("outofstock") && $card.find(".out-of-stock").length === 0`.
- **partydrinks** (`partydrinks.mjs`): out of stock when the `.product-card`
  contains a `.out-of-stock-image` node. Use
  `in_stock = $card.find(".out-of-stock-image").length === 0`.

All other adapters (didico, sid, whiskeybrands, nokov, whiskystore) set
`in_stock: true` unconditionally; their listings do not carry OOS items in a
detectable way, so they self-exclude.

### 3. Matcher threading

- `src/lib/cron-orchestrator.ts`:
  - `SbRaw` type + `loadRawForMatch` select: add `in_stock`.
  - `stageMatch`: include `in_stock: String(r.in_stock)` in the
    `competitor_prices_record` payload row.
  - Dedup tie-break (keep-cheapest per (product, shop)): prefer an in-stock offer
    over an out-of-stock one, then cheapest. So an in-stock, slightly pricier
    listing beats a cheaper OOS listing for the same (product, shop).
- `scripts/match-competitors.mjs` (manual CLI matcher): mirror the same select +
  payload change so a manual run does not overwrite the flag with the default.

### 4. Read-side exclusion (`src/lib/competitors.ts`)

- `RawCompetitorProduct.competitor_prices_latest[]`: add `in_stock: boolean`.
- The two `select` strings that read `competitor_prices_latest` (in
  `fetchCompetitorProducts`): add `in_stock`.
- `getCompetitorPriceData`: in the `comps` filter chain (alongside the existing
  price + wrong-match filters), drop offers where `in_stock === false`.
- `getPriceOutliers`: skip offers where `in_stock === false` (same place it skips
  wrong-match pairs), so an OOS listing never lands in the review strip either.

Use `in_stock !== false` (not `=== true`) so null/undefined stays in-stock
(fail-open).

## Testing and verification

- **Adapter unit check:** run each of the three adapters against a live category
  page known to contain an OOS item; assert the OOS product yields
  `in_stock: false` with its price, and an in-stock product yields
  `in_stock: true`. A small scratch script (like `probe-oos.mjs`) drives this.
- **End-to-end on prod data:** apply `db/049` live, trigger the cron manually
  (`POST /api/cron/sync-all` with `X-Cron-Secret`), then query
  `competitor_prices` for today's `in_stock = false` rows per shop and confirm the
  count is plausible (single digits to low tens per shop).
- **Read path:** confirm a product whose lowest offer is a now-flagged OOS
  listing either shows the next in-stock competitor as lowest, or drops out of the
  comparison if that was its only competitor. Spot-check one such product on
  `/competitors` after the run.
- **Regression:** the KPI ribbon counts (undercut / even / above) shift only by
  the excluded OOS offers; no crash when a product loses all competitors.

## Rollout

1. Land `db/049` (additive, applied live via `apply_migration`).
2. Ship the adapter + matcher + read changes.
3. Deploy (push to `main` auto-deploys to Vercel).
4. Trigger one manual cron run to populate `in_stock` on today's snapshot so the
   effect is visible same-day rather than waiting for 03:00 UTC.

## Risks

- **Selector drift:** a shop restyles its listing and the OOS class changes. Fail-
  open means we silently revert to counting OOS offers (today's behaviour), not a
  crash or a hidden real offer. Acceptable; revisit if a shop's OOS volume is high.
- **Dedup edge:** two listings on one shop match the same product, one OOS and
  cheaper. The in-stock tie-break handles this so we keep the sellable offer.
```
