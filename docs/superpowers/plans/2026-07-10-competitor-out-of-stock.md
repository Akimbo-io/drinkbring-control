# Exclude Out-of-Stock Competitor Offers — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop out-of-stock competitor listings from counting in the `/competitors` price comparison by capturing an `in_stock` flag at scrape time and excluding `in_stock = false` offers on read.

**Architecture:** Thread one boolean, `in_stock`, along the existing pipeline — adapter row → `competitor_products_raw` → matcher → `competitor_prices` → `competitor_prices_latest` view → `competitors.ts` read. Three adapters (drinkstrade, avanti, partydrinks) detect the OOS marker on the category listing they already fetch; every other adapter and every existing row defaults to in-stock. The read layer drops OOS offers exactly where it already drops wrong-matches.

**Tech Stack:** Next.js 16 (App Router), TypeScript, Supabase Postgres (RPCs + a view), Node `.mjs` scrapers with cheerio, WooCommerce Store API for avanti.

## Global Constraints

- **No em dashes** in code comments, commit messages, or any generated copy. Use commas or parentheses. (User rule.)
- **Scraper code is duplicated:** per-shop adapters exist in BOTH `src/lib/scrape/<shop>.mjs` (prod cron) and `scripts/scrape/<shop>.mjs` (manual CLI). Adapter edits MUST hit both copies. `matcher.mjs` is unified (do not touch for this work).
- **Fail-open:** `in_stock` is only ever set `false` on a positive OOS signal. Missing/unknown = in-stock. Read side uses `in_stock !== false`, never `=== true`, so null/undefined counts as in-stock.
- **Supabase project id:** `aiyosscshyvsozookfeb` (drinkbring-control, prod). Migrations apply live via the Supabase MCP `apply_migration`.
- **Do not re-grant RPCs to anon.** `create or replace function` preserves the existing ACL; db/045 revoked anon on these write RPCs and must stay revoked.
- **BG UI:** any user-facing string stays Bulgarian, informal "ти". (No user-facing strings are added in this plan — exclusion is silent.)

---

## Setup: isolated branch

The primary working tree has unrelated uncommitted mobile-usability WIP (all UI
files; none overlap this feature). Work in an isolated worktree off `main` so the
feature gets a clean history and a clean PR, and the WIP is never touched.

- [ ] **Create the worktree and copy the spec in**

```bash
cd "C:/Users/babas/OneDrive/Documents/Coding/Alcohol"
git worktree add -b feat/competitor-oos ../Alcohol-oos main
# bring the reviewed spec onto the feature branch
mkdir -p ../Alcohol-oos/docs/superpowers/specs ../Alcohol-oos/docs/superpowers/plans
cp docs/superpowers/specs/2026-07-10-competitor-out-of-stock-design.md ../Alcohol-oos/docs/superpowers/specs/
cp docs/superpowers/plans/2026-07-10-competitor-out-of-stock.md ../Alcohol-oos/docs/superpowers/plans/
cd ../Alcohol-oos
cp "C:/Users/babas/OneDrive/Documents/Coding/Alcohol/.env" .env   # local scrape/match creds
npm install    # populate node_modules in the worktree (cheerio, supabase-js)
git add docs/superpowers && git commit -m "docs(competitors): OOS exclusion spec + plan"
```

Expected: new dir `../Alcohol-oos` on branch `feat/competitor-oos`, spec+plan committed. All remaining tasks run from `../Alcohol-oos`.

---

## Task 1: Migration — `in_stock` columns, RPCs, view

**Files:**
- Create: `db/049_competitor_in_stock.sql`
- Apply: Supabase MCP `apply_migration` to project `aiyosscshyvsozookfeb`

**Interfaces:**
- Produces: `competitor_products_raw.in_stock` and `competitor_prices.in_stock` (`boolean not null default true`); the two write RPCs read `r->>'in_stock'`; `competitor_prices_latest` view exposes `in_stock`.

- [ ] **Step 1: Write the migration file**

Create `db/049_competitor_in_stock.sql`:

```sql
-- DrinkBring Control: competitor stock flag.
--
-- Three shops (drinkstrade, avanti, partydrinks) keep out-of-stock bottles in
-- their category listing WITH a price. We scrape that price nightly, so an
-- unavailable competitor could win the comparison. Record an in_stock flag at
-- scrape time and exclude out-of-stock offers on read. Default true so every
-- existing row, and every shop we cannot detect, stays counted (fail-open).

alter table public.competitor_products_raw
  add column if not exists in_stock boolean not null default true;

alter table public.competitor_prices
  add column if not exists in_stock boolean not null default true;

-- Raw upsert carries in_stock (blank/absent coalesces to true = fail-open).
create or replace function public.competitor_products_raw_upsert(p_rows jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare v_count int;
begin
  insert into public.competitor_products_raw
    (shop_id, url, name, price, currency, volume_ml, abv, brand, category, image, raw, in_stock)
  select
    r->>'shop_id',
    r->>'url',
    r->>'name',
    nullif(r->>'price','')::numeric,
    coalesce(r->>'currency', 'BGN'),
    nullif(r->>'volume_ml','')::integer,
    nullif(r->>'abv','')::numeric,
    r->>'brand',
    r->>'category',
    r->>'image',
    r->'raw',
    coalesce((nullif(r->>'in_stock',''))::boolean, true)
  from jsonb_array_elements(p_rows) r
  on conflict (shop_id, url) do update set
    name       = excluded.name,
    price      = excluded.price,
    currency   = excluded.currency,
    volume_ml  = coalesce(excluded.volume_ml, public.competitor_products_raw.volume_ml),
    abv        = coalesce(excluded.abv, public.competitor_products_raw.abv),
    brand      = coalesce(excluded.brand, public.competitor_products_raw.brand),
    category   = coalesce(excluded.category, public.competitor_products_raw.category),
    image      = coalesce(excluded.image, public.competitor_products_raw.image),
    raw        = excluded.raw,
    in_stock   = excluded.in_stock,
    scraped_at = now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Prices record carries in_stock too.
create or replace function public.competitor_prices_record(p_rows jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare v_count int;
begin
  insert into public.competitor_prices
    (product_id, shop_id, scrape_date, price, currency, url, match_confidence, raw_name, raw_volume_ml, in_stock)
  select
    (r->>'product_id')::bigint,
    r->>'shop_id',
    coalesce(nullif(r->>'scrape_date','')::date, current_date),
    nullif(r->>'price','')::numeric,
    coalesce(r->>'currency', 'BGN'),
    r->>'url',
    nullif(r->>'match_confidence','')::numeric,
    r->>'raw_name',
    nullif(r->>'raw_volume_ml','')::integer,
    coalesce((nullif(r->>'in_stock',''))::boolean, true)
  from jsonb_array_elements(p_rows) r
  on conflict (product_id, shop_id, scrape_date) do update set
    price            = excluded.price,
    url              = excluded.url,
    match_confidence = excluded.match_confidence,
    raw_name         = excluded.raw_name,
    raw_volume_ml    = excluded.raw_volume_ml,
    in_stock         = excluded.in_stock,
    observed_at      = now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Latest view exposes in_stock so the read layer can exclude OOS offers.
-- Keeps the db/026 7-day freshness window and the distinct-on-latest ordering,
-- so today's stock state wins for each (product, shop).
create or replace view public.competitor_prices_latest as
select distinct on (product_id, shop_id)
  product_id, shop_id, scrape_date, price, currency, url, match_confidence, in_stock
from public.competitor_prices
where scrape_date >= (
  select max(scrape_date) from public.competitor_prices
) - interval '7 days'
order by product_id, shop_id, scrape_date desc;
```

- [ ] **Step 2: Apply the migration to prod**

Use the Supabase MCP `apply_migration` tool: project `aiyosscshyvsozookfeb`, name `049_competitor_in_stock`, body = the file contents above.

- [ ] **Step 3: Verify columns, defaults, and view**

Run via Supabase MCP `execute_sql` (project `aiyosscshyvsozookfeb`):

```sql
select table_name, column_name, data_type, column_default
from information_schema.columns
where table_name in ('competitor_products_raw','competitor_prices')
  and column_name = 'in_stock'
order by table_name;
-- Expect two rows, data_type boolean, column_default true.

select count(*) as latest_rows, count(*) filter (where in_stock) as in_stock_true
from competitor_prices_latest;
-- Expect latest_rows == in_stock_true (all existing rows defaulted true).
```

Expected: both columns present as `boolean default true`; the view selects `in_stock` with every current row `true`.

- [ ] **Step 4: Commit**

```bash
git add db/049_competitor_in_stock.sql
git commit -m "feat(competitors): db/049 add in_stock to raw+prices, RPCs, latest view"
```

---

## Task 2: Adapter OOS detection (three shops, both copies)

**Files:**
- Modify: `src/lib/scrape/avanti.mjs` and `scripts/scrape/avanti.mjs`
- Modify: `src/lib/scrape/drinkstrade.mjs` and `scripts/scrape/drinkstrade.mjs`
- Modify: `src/lib/scrape/partydrinks.mjs` and `scripts/scrape/partydrinks.mjs`
- Verify: throwaway `scripts/_verify-oos.mjs` (deleted after use)

**Interfaces:**
- Produces: adapter row objects for these three shops now include `in_stock: boolean`. All other adapters are unchanged (RPC defaults their rows to `true`).

- [ ] **Step 1: avanti — add the stock flag from the Store API**

In BOTH `src/lib/scrape/avanti.mjs` and `scripts/scrape/avanti.mjs`, in `toRow`, add `in_stock` to the returned object (place it just before `raw:`):

```js
    image: p?.images?.[0]?.src ?? "",
    // WooCommerce Store API stock flag. OOS products still carry a price, so we
    // keep them but mark them out of stock. Fail-open: only false when the API
    // explicitly says so.
    in_stock: p?.is_in_stock !== false,
    raw: { source: id },
```

- [ ] **Step 2: drinkstrade — detect the WooCommerce OOS card**

In BOTH `src/lib/scrape/drinkstrade.mjs` and `scripts/scrape/drinkstrade.mjs`, inside the `$(".wd-product").each(...)` callback, compute the flag and add it to the pushed row. Add just after `const price = parsePriceEur(bgnTxt || allText);`:

```js
    // WooCommerce marks sold-out cards with class "outofstock" and a
    // ".wd-product-stock.out-of-stock" line reading "Изчерпан". Fail-open.
    const inStock =
      !$card.hasClass("outofstock") && $card.find(".out-of-stock").length === 0;
```

and add to the `out.push({ ... })` object, just before `raw:`:

```js
      in_stock: inStock,
      raw: { source: "drinkstrade", page },
```

- [ ] **Step 3: partydrinks — detect the out-of-stock image overlay**

In BOTH `src/lib/scrape/partydrinks.mjs` and `scripts/scrape/partydrinks.mjs`, inside the `$(".product-card").each(...)` callback, add after `const price = parsePriceEur(allText);`:

```js
    // partydrinks overlays sold-out cards with <div class="image out-of-stock-image">.
    // The card still shows a price. Fail-open: only false when the overlay exists.
    const inStock = $card.find(".out-of-stock-image").length === 0;
```

and add to the `out.push({ ... })` object, just before `raw:`:

```js
      in_stock: inStock,
      raw: { source: "partydrinks", page },
```

- [ ] **Step 4: Write the verification probe**

Create `scripts/_verify-oos.mjs`:

```js
/** Verify the three adapters tag out-of-stock listings correctly. */
import * as avanti from "./scrape/avanti.mjs";
import * as drinkstrade from "./scrape/drinkstrade.mjs";
import * as partydrinks from "./scrape/partydrinks.mjs";

async function sample(mod, limit = 400) {
  let n = 0, oos = 0, oosWithPrice = 0, inStock = 0;
  const examples = [];
  for await (const r of mod.listProducts()) {
    n++;
    if (r.in_stock === false) {
      oos++;
      if (r.price && r.price !== "") oosWithPrice++;
      if (examples.length < 3) examples.push(`${r.name.slice(0, 40)} | price=${r.price} | in_stock=${r.in_stock}`);
    } else inStock++;
    if (n >= limit) break;
  }
  return { id: mod.id, n, inStock, oos, oosWithPrice, examples };
}

for (const mod of [drinkstrade, partydrinks, avanti]) {
  const s = await sample(mod);
  console.log(`\n=== ${s.id} ===`);
  console.log(`scanned=${s.n} in_stock=${s.inStock} oos=${s.oos} oosWithPrice=${s.oosWithPrice}`);
  for (const e of s.examples) console.log("  OOS:", e);
}
console.log("\ndone");
```

- [ ] **Step 5: Run the probe and confirm OOS items are flagged with a price**

```bash
node scripts/_verify-oos.mjs
```

Expected: each shop reports `oos > 0` and `oosWithPrice == oos` (out-of-stock listings still have a price, just flagged). drinkstrade and partydrinks should each surface several; avanti a few. Every OOS example prints `in_stock=false` with a non-empty `price`. If a shop reports `oos=0`, its listing had no OOS item in the sampled pages — re-run with a larger `limit` or a category known to contain a gift-set/sold-out bottle before proceeding.

- [ ] **Step 6: Delete the probe and commit the adapters**

```bash
rm scripts/_verify-oos.mjs
git add src/lib/scrape/avanti.mjs src/lib/scrape/drinkstrade.mjs src/lib/scrape/partydrinks.mjs \
        scripts/scrape/avanti.mjs scripts/scrape/drinkstrade.mjs scripts/scrape/partydrinks.mjs
git commit -m "feat(competitors): detect out-of-stock listings in drinkstrade, partydrinks, avanti"
```

---

## Task 3: Thread `in_stock` through the matcher (cron + CLI)

**Files:**
- Modify: `src/lib/cron-orchestrator.ts` (`SbRaw` type, `loadRawForMatch`, `stageMatch`)
- Modify: `scripts/match-competitors.mjs` (`loadRaw`, `priceRows`, dedupe)

**Interfaces:**
- Consumes: `competitor_products_raw.in_stock` (Task 1), adapter rows carrying it (Task 2).
- Produces: `competitor_prices_record` payload rows now include `in_stock` as `"true"`/`"false"`; per (product, shop) dedupe prefers an in-stock offer, then the cheaper price.

- [ ] **Step 1: cron-orchestrator — extend `SbRaw` and the raw select**

In `src/lib/cron-orchestrator.ts`, add `in_stock` to the `SbRaw` type:

```ts
type SbRaw = {
  id: number;
  shop_id: string;
  url: string;
  name: string;
  price: number | null;
  currency: string | null;
  volume_ml: number | null;
  scraped_at: string | null;
  in_stock: boolean | null;
};
```

and add the column to the `loadRawForMatch` select string:

```ts
      .select("id, shop_id, url, name, price, currency, volume_ml, scraped_at, in_stock")
```

- [ ] **Step 2: cron-orchestrator — include `in_stock` in the recorded row**

In `stageMatch`, in the `priceRows.push({ ... })` object, add (after `raw_volume_ml`):

```ts
        raw_volume_ml: r.volume_ml != null ? String(r.volume_ml) : "",
        // Carry stock state into competitor_prices so the read layer can exclude
        // out-of-stock offers. Absent/unknown stays in-stock (fail-open).
        in_stock: r.in_stock === false ? "false" : "true",
```

- [ ] **Step 3: cron-orchestrator — dedupe prefers in-stock, then cheapest**

Replace the existing `byPair` dedupe block in `stageMatch`:

```ts
    // Dedupe by (product, shop): prefer an in-stock offer over an out-of-stock
    // one, and among equals keep the cheapest.
    const byPair = new Map<string, Record<string, string>>();
    for (const row of priceRows) {
      const key = `${row.product_id}|${row.shop_id}`;
      const existing = byPair.get(key);
      if (!existing) { byPair.set(key, row); continue; }
      const rowIn = row.in_stock !== "false";
      const exIn = existing.in_stock !== "false";
      if (rowIn !== exIn) { if (rowIn) byPair.set(key, row); continue; }
      const myPrice = Number(row.price || "Infinity");
      const exPrice = Number(existing.price || "Infinity");
      if (myPrice < exPrice) byPair.set(key, row);
    }
    const deduped = [...byPair.values()];
```

- [ ] **Step 4: CLI matcher — mirror the three changes**

In `scripts/match-competitors.mjs`:

(a) add `in_stock` to the `loadRaw` select (line ~104):

```js
    const url = `/competitor_products_raw?select=id,shop_id,url,name,price,currency,volume_ml,in_stock${shopFilter}${matchedFilter}&order=id&limit=${pageSize}&offset=${from}`;
```

(b) add `in_stock` to the `priceRows.push({ ... })` object (after `raw_volume_ml`):

```js
          raw_volume_ml: r.volume_ml != null ? String(r.volume_ml) : "",
          in_stock: r.in_stock === false ? "false" : "true",
```

(c) replace the `dedupedByPair` block to prefer in-stock, then cheapest:

```js
  const dedupedByPair = new Map();
  for (const row of priceRows) {
    const key = `${row.product_id}|${row.shop_id}`;
    const existing = dedupedByPair.get(key);
    if (!existing) { dedupedByPair.set(key, row); continue; }
    const rowIn = row.in_stock !== "false";
    const exIn = existing.in_stock !== "false";
    if (rowIn !== exIn) { if (rowIn) dedupedByPair.set(key, row); continue; }
    const myPrice = Number(row.price ?? Infinity);
    const exPrice = Number(existing.price ?? Infinity);
    if (myPrice < exPrice) dedupedByPair.set(key, row);
  }
  const deduped = [...dedupedByPair.values()];
```

- [ ] **Step 5: Typecheck**

```bash
npx tsc --noEmit
```

Expected: no new errors from `cron-orchestrator.ts`. (Pre-existing project errors, if any, are unchanged; verify none reference `in_stock` or `SbRaw`.)

- [ ] **Step 6: Commit**

```bash
git add src/lib/cron-orchestrator.ts scripts/match-competitors.mjs
git commit -m "feat(competitors): thread in_stock through cron + CLI matcher, prefer in-stock on dedupe"
```

---

## Task 4: Exclude OOS offers on read (`competitors.ts`)

**Files:**
- Modify: `src/lib/competitors.ts` (`RawCompetitorProduct` type, `fetchCompetitorProducts` select, `getCompetitorPriceData` filter, `getPriceOutliers` skip)

**Interfaces:**
- Consumes: `competitor_prices_latest.in_stock` (Task 1).
- Produces: an offer with `in_stock === false` never contributes to lowest / avg / max / rank / suggestions / outlier review.

- [ ] **Step 1: Add `in_stock` to the row type**

In `src/lib/competitors.ts`, in `RawCompetitorProduct.competitor_prices_latest[]`, add the field:

```ts
  competitor_prices_latest: Array<{
    shop_id: string;
    price: number | null;
    currency: string;
    url: string | null;
    match_confidence: number | null;
    scrape_date: string;
    in_stock: boolean | null;
    competitor_shops: { name: string } | null;
  }>;
```

- [ ] **Step 2: Select `in_stock` from the view**

In `fetchCompetitorProducts`, add `in_stock` to the nested select:

```ts
        `id, name, sku, price, url, cloudcart_id, image, availability,
         competitor_prices_latest!inner (
           shop_id, price, currency, url, match_confidence, scrape_date, in_stock,
           competitor_shops ( name )
         )`,
```

- [ ] **Step 3: Drop OOS offers in `getCompetitorPriceData`**

In `getCompetitorPriceData`, add an `in_stock` filter to the `comps` chain (right after the `.map(...toEur...)`, before the wrong-match filter):

```ts
    const comps = p.competitor_prices_latest
      .map((c) => ({ ...c, price: toEur(c.price, c.currency) }))
      .filter((c) => c.price != null)
      // Out-of-stock competitor listings are not real offers: exclude them from
      // lowest / avg / max / rank / suggestions. Fail-open (null stays counted).
      .filter((c) => c.in_stock !== false)
      .filter((c) => !wrongMatch.has(dismissalKey(p.id, c.shop_id)));
```

- [ ] **Step 4: Skip OOS offers in `getPriceOutliers`**

In `getPriceOutliers`, inside the `for (const c of p.competitor_prices_latest)` loop, add the skip alongside the wrong-match skip:

```ts
    for (const c of p.competitor_prices_latest) {
      if (wrongMatch.has(dismissalKey(p.id, c.shop_id))) continue;
      if (c.in_stock === false) continue;
```

- [ ] **Step 5: Build**

```bash
npm run build
```

Expected: build succeeds; no type error on the new `in_stock` field.

- [ ] **Step 6: Commit**

```bash
git add src/lib/competitors.ts
git commit -m "feat(competitors): exclude out-of-stock competitor offers from the comparison"
```

---

## Task 5: End-to-end on prod data, then deploy

**Files:** none (operational). Uses `scripts/scrape-competitors.mjs` + `scripts/match-competitors.mjs` against prod, then the GitHub/Vercel deploy.

- [ ] **Step 1: Repopulate the three shops with the stock flag**

From `../Alcohol-oos` (with `.env` present), scrape the three culprits and rematch. Run per-shop to stay quick (confirm the script's `--shop` flag; omit it to sweep all):

```bash
node --env-file=.env scripts/scrape-competitors.mjs --shop drinkstrade
node --env-file=.env scripts/scrape-competitors.mjs --shop partydrinks
node --env-file=.env scripts/scrape-competitors.mjs --shop avanti
node --env-file=.env scripts/match-competitors.mjs --rematch-all
```

Expected: scrape upserts raw rows (now with `in_stock`), match writes `competitor_prices` rows carrying `in_stock`.

- [ ] **Step 2: Confirm OOS rows landed in today's snapshot**

Supabase MCP `execute_sql` (project `aiyosscshyvsozookfeb`):

```sql
select shop_id,
       count(*)                                   as rows_today,
       count(*) filter (where not in_stock)       as oos_today
from competitor_prices
where scrape_date = current_date
group by shop_id
order by oos_today desc;
```

Expected: `drinkstrade`, `partydrinks`, `avanti` show `oos_today > 0`; other shops show `0`.

- [ ] **Step 3: Confirm the read layer would now exclude them**

```sql
-- Products whose current lowest offer is an out-of-stock listing: these are the
-- ones that were being shown wrong and will now drop or re-rank.
with lat as (
  select product_id, shop_id, price, in_stock,
         row_number() over (partition by product_id order by price asc nulls last, scrape_date desc) rn
  from competitor_prices_latest
  where price is not null
)
select count(*) as lowest_was_oos
from lat where rn = 1 and in_stock = false;
```

Expected: a small positive count — these products had an out-of-stock competitor as their "lowest" and are exactly the bug the user reported.

- [ ] **Step 4: Push and open the PR**

```bash
git push -u origin feat/competitor-oos
gh pr create --base main --title "Exclude out-of-stock competitor offers from /competitors" \
  --body "$(cat <<'EOF'
Out-of-stock competitor listings (drinkstrade, partydrinks, avanti keep them in
the category listing with a price) no longer count in the comparison.

- db/049: in_stock on competitor_products_raw + competitor_prices + latest view
- adapters flag out-of-stock listings (fail-open)
- matcher threads the flag; dedupe prefers in-stock
- competitors.ts drops in_stock=false from lowest/avg/max/rank/suggestions/outliers

Verified on live listings and prod data (see docs/superpowers/specs/2026-07-10-competitor-out-of-stock-design.md).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
```

Merging to `main` auto-deploys to Vercel (deploy lineage: auto-deploy on push to main).

- [ ] **Step 5: Post-deploy spot check**

After the deploy is live, open `/competitors`, find a product from Step 3's set, and confirm its lowest offer is now an in-stock competitor (or it dropped out if that was its only competitor). Trigger one manual cron run (`POST /api/cron/sync-all` with `X-Cron-Secret`) if you want the whole roster refreshed with the flag same-day rather than waiting for 03:00 UTC.

- [ ] **Step 6: Clean up the worktree (after merge)**

```bash
cd "C:/Users/babas/OneDrive/Documents/Coding/Alcohol"
git worktree remove ../Alcohol-oos
```

---

## Self-Review

**Spec coverage:**
- Data model (db/049) → Task 1. ✅
- Detection in three adapters (both copies) → Task 2. ✅
- Matcher threading + in-stock dedupe tie-break (cron + CLI) → Task 3. ✅
- Read-side exclusion in `getCompetitorPriceData` + `getPriceOutliers` → Task 4. ✅
- Fail-open (`!== false`) → enforced in Tasks 1 (coalesce true), 2 (only false on signal), 3, 4. ✅
- Silent exclusion, no UI badge (chosen UX) → no component changes anywhere. ✅
- Testing/verification (probe + DB queries) → Tasks 2 and 5. ✅
- Rollout (apply migration, deploy, optional manual cron) → Tasks 1 and 5. ✅

**Type consistency:** `in_stock` is `boolean` in the view/DB, `boolean | null` on `SbRaw` and `RawCompetitorProduct`, and serialized as the strings `"true"`/`"false"` only inside the RPC payload rows (matching the existing all-string payload convention). Read comparisons use `!== false` / `=== false` consistently. Adapter rows use a real boolean. No signature drift.

**Placeholder scan:** no TBD/TODO; every code step shows complete code; selectors are the verified live values, not guesses.
