# Catalog product search + image regeneration — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a worker search up any DrinkBring product from `/catalog`, open it in the existing Прегледай panel, and there edit its text **and** regenerate its photos from a web image they pick themselves.

**Architecture:** Two additive surfaces on top of code that already works. A new „Търси наш продукт" panel mirrors the existing competitor lookup and opens `PushModal` for any product (today only three pending-push queues are reachable). Inside `PushModal`, a new СНИМКИ section searches the web for source photos, hands the picked one to the existing `/api/catalog/generate-images` pipeline, and pushes the resulting three slides through `/api/cloudcart/push/commit`, which grows an image-replace path.

**Tech Stack:** Next.js (App Router, `next/dist/docs` conventions — **read them before writing route code**), React 19 client components, Supabase (Postgres + pg_trgm), CloudCart JSON:API v2, TypeScript strict.

**Spec:** `docs/superpowers/specs/2026-07-22-catalog-product-search-and-image-regeneration-design.md`

**Worktree:** `C:/Users/babas/.worktrees/drinkbring-catalog-search` on branch `feat/catalog-product-search-and-images`. ⚠️ The main checkout at `OneDrive/Documents/Coding/Alcohol` is shared with another session that switches branches — **do all work in the worktree**, and never `git add -A`.

## Global Constraints

- **Bulgarian UI copy, informal „ти"** everywhere the worker sees text. No em dashes (use commas or parentheses).
- **No emoji in generated product copy.** UI status icons are fine.
- **Every live CloudCart write stays behind `isLiveMode()`** — training mode must remain fully inert.
- **`pnpm`, never `npm`** in this repo (npm damages the tree; repair with `pnpm install --force`).
- **Fail-closed on safety gates.** A guard that cannot verify must refuse, never fall open. Only "not configured at all" may fall open.
- Verify with `pnpm exec tsc --noEmit` and `pnpm exec eslint <files>` before each commit.
- Node test scripts run as `node --env-file=.env <script>` or `npx tsx --test <script>`; `.env` is CRLF, so `dev-api.mjs`-style parsers need vars pre-exported.
- Commit messages end with `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.
- **Never export non-handler symbols from a `route.ts`.** Next typechecks route
  files against a fixed shape, and a test importing a route pulls `@/lib/auth` →
  `next/headers`, which throws outside a request scope. Pure helpers that need
  testing live in `src/lib/`.

---

### Task 0: Prepare the worktree

A `git worktree` does not get `node_modules` (it is gitignored), so every
`pnpm exec` / `pnpm dev` / `npx tsx` command below fails until dependencies are
installed there.

- [ ] **Step 1: Install dependencies in the worktree**

```bash
cd C:/Users/babas/.worktrees/drinkbring-catalog-search
pnpm install
```

Expected: completes without the "Ignored build scripts" error blocking. **This
repo is pnpm** — running `npm install` damages the tree (repair with
`pnpm install --force`).

- [ ] **Step 2: Copy the environment file**

`.env` is gitignored, so the worktree has none, and every verification step
below reads it.

```bash
cp "C:/Users/babas/OneDrive/Documents/Coding/Alcohol/.env" .
```

- [ ] **Step 3: Confirm the toolchain answers**

```bash
pnpm exec tsc --noEmit
```

Expected: clean (this is the pre-existing baseline; if it already errors, fix
that before starting, or you cannot tell your own errors apart from inherited
ones).

---

### Task 1: Fuzzy search RPC for our own products (db/052)

Gives the new panel the same typo tolerance the competitor panel has. Measured
today: `makalan` → 150 competitor offers but **0** of our products, because
`getProducts()` uses a plain `ILIKE %q%`.

Returning `setof public.products` (rather than a hand-written `returns table`)
avoids declaring column types that must match `public.products` exactly — a
mismatch there fails at call time with "structure of query does not match
function result type".

**Files:**
- Create: `db/052_products_trgm_search.sql`

**Interfaces:**
- Consumes: nothing (pg_trgm already enabled by `db/051`).
- Produces: RPC `public.products_search(p_q text, p_q2 text, p_limit int, p_threshold real) returns setof public.products`, rows ordered most-similar first.

- [ ] **Step 1: Write the migration**

```sql
-- db/052_products_trgm_search.sql
-- DrinkBring Control: typo-tolerant fuzzy search over OUR OWN catalog.
--
-- The new „Търси наш продукт" panel on /catalog sits directly under the
-- competitor price lookup, which has been fuzzy since db/051. Ours matched with
-- a plain ILIKE, so the two panels behaved visibly differently: typing
-- "makalan" returned 150 competitor offers and 0 of our products.
--
-- Same reasoning as db/051: STRICT word similarity (word-boundary anchored),
-- not plain word_similarity, which over-credits substring overlap and buries
-- the real match under lookalikes. Threshold 0.4 is the calibrated sweet spot.

create extension if not exists pg_trgm with schema extensions;

-- GIN trigram index accelerates the %>> strict-word-similarity operator.
create index if not exists products_name_trgm
  on public.products using gin (name extensions.gin_trgm_ops);

-- p_q  = the most distinctive typed token (≈ the brand)
-- p_q2 = its cyrillic->latin alias-expanded form ("" when identical)
--
-- Returns `setof public.products` so the shape always matches the table and the
-- API route's existing projection keeps working unchanged. security invoker:
-- runs as the caller, honoring the products table's RLS read policy.
create or replace function public.products_search(
  p_q         text,
  p_q2        text,
  p_limit     int,
  p_threshold real
)
returns setof public.products
language plpgsql
stable
security invoker
set search_path = public, extensions
as $$
begin
  perform set_config('pg_trgm.strict_word_similarity_threshold', p_threshold::text, true);
  return query
    select p.*
    from public.products p
    where p.name %>> p_q
       or (p_q2 <> '' and p.name %>> p_q2)
    order by greatest(
      strict_word_similarity(p_q, p.name),
      case when p_q2 <> '' then strict_word_similarity(p_q2, p.name) else 0::real end
    ) desc
    limit p_limit;
end;
$$;

revoke all on function public.products_search(text, text, int, real) from public;
grant execute on function public.products_search(text, text, int, real) to anon, authenticated;
```

- [ ] **Step 2: Apply it to the live database**

This repo applies migrations through the Supabase MCP `apply_migration` tool (as
db/051 was). If the MCP is not authorized in this session, apply it via the
Supabase SQL editor and note that in the commit message.

- [ ] **Step 3: Verify the RPC answers, and that it fixes the typo case**

```bash
cd C:/Users/babas/.worktrees/drinkbring-catalog-search
node -e "
const fs=require('fs');
const env=Object.fromEntries(fs.readFileSync('.env','utf8').split(/\r?\n/).filter(l=>l&&!l.startsWith('#')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i).trim(), l.slice(i+1).trim()];}));
const url=env.NEXT_PUBLIC_SUPABASE_URL, key=env.SUPABASE_SERVICE_ROLE_KEY;
const H={apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'};
(async()=>{
  for (const [q,q2] of [['macallan',''],['makalan','macallan'],['jameson','']]) {
    const r=await fetch(url+'/rest/v1/rpc/products_search',{method:'POST',headers:H,body:JSON.stringify({p_q:q,p_q2:q2,p_limit:12,p_threshold:0.4})});
    const j=await r.json();
    console.log((q+'/'+q2).padEnd(20),r.status,Array.isArray(j)?j.length+' hits | '+(j[0]?j[0].name:''):JSON.stringify(j).slice(0,140));
  }
})();
"
```

Expected: all three return HTTP 200 with ≥1 hit. **`makalan/macallan` must now
return Macallan rows** — that is the whole point of this task; before the
migration the equivalent ILIKE query returned 0.

- [ ] **Step 4: Commit**

```bash
git add db/052_products_trgm_search.sql
git commit -m "feat(catalog): fuzzy search RPC over our own products (db/052)

Mirrors db/051 for public.products so the new „Търси наш продукт\" panel
matches typos the way the competitor panel already does: \"makalan\" found
150 competitor offers but 0 of ours.

Returns setof public.products so the shape can never drift from the table.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: `/api/products/search` returns `cloudcart_id` and uses the RPC

`PushModal` is keyed by `cloudcart_id`; the route does not currently return it,
so a result row cannot be opened. Same route also switches from
`getProducts({search})` (ILIKE) to the new fuzzy RPC, falling back to ILIKE when
the RPC is unavailable (migration not applied yet in some environment).

**Files:**
- Create: `src/lib/product-search-query.ts`
- Create: `scripts/_products-search.test.mts`
- Modify: `src/app/api/products/search/route.ts`

**Interfaces:**
- Consumes: `public.products_search` RPC from Task 1; `aliasFor` from `@/lib/scrape/brand-aliases.mjs`; `getProducts` from `@/lib/products`.
- Produces:
  - `src/lib/product-search-query.ts` exporting `queryVariants(q: string): string[]` and `primaryToken(q: string): string`.
  - `GET /api/products/search?q=<term>` → `{ ok: true, products: Array<{ cloudcart_id: number | null, sku, name, category, brand_name, description, price, discount_price, currency, image, url }> }`. **`cloudcart_id` is the new field**; every other field keeps its current name and meaning (the Video Studio picker consumes them).

- [ ] **Step 1: Write the failing test**

Create `scripts/_products-search.test.mts`:

```typescript
/**
 * Unit test for the product-search query helpers. No network, no DB — asserts
 * the query-variant expansion that bridges cyrillic to latin (what makes
 * „макалан" find „Macallan") and the distinctive-token pick that gates the
 * fuzzy match.
 *
 * These live in src/lib/, NOT in the route: importing a route module pulls
 * next/headers through @/lib/auth, which throws outside a request scope.
 *
 * Run: npx tsx --test scripts/_products-search.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { queryVariants, primaryToken } from "../src/lib/product-search-query.ts";

test("queryVariants expands a cyrillic brand to its latin form", () => {
  const v = queryVariants("макалан");
  assert.ok(v.includes("макалан"), "keeps the typed form");
  assert.ok(v.includes("macallan"), "adds the alias-expanded form");
});

test("queryVariants returns a single entry when nothing expands", () => {
  assert.deepEqual(queryVariants("macallan 12"), ["macallan 12"]);
});

test("primaryToken picks the longest (most distinctive) token", () => {
  assert.equal(primaryToken("macallan 12 double cask"), "macallan");
  assert.equal(primaryToken("jack daniels"), "daniels");
});

test("primaryToken is empty for an all-short query", () => {
  assert.equal(primaryToken("a of"), "");
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd C:/Users/babas/.worktrees/drinkbring-catalog-search
npx tsx --test scripts/_products-search.test.mts
```

Expected: FAIL — `src/lib/product-search-query.ts` does not exist.

- [ ] **Step 3: Create the helper module**

`src/lib/product-search-query.ts`:

```typescript
/**
 * Query shaping for the product search — pure, so it is unit-testable without
 * dragging a route (and therefore next/headers) into the test process.
 *
 * Catalog names are mostly Latin ("Macallan") while Bulgarian users type
 * cyrillic ("макалан"), and naive transliteration won't bridge that
 * (makalan ≠ macallan), so we reuse the matcher's curated brand-alias map.
 */
import { aliasFor } from "@/lib/scrape/brand-aliases.mjs";

/** The query as typed, plus a brand-alias-expanded variant when it differs. */
export function queryVariants(q: string): string[] {
  const low = q.toLowerCase();
  const expanded = low
    .split(/\s+/)
    .map((tok) => (aliasFor(tok)?.[0] as string | undefined) ?? tok)
    .join(" ");
  return expanded !== low ? [q, expanded] : [q];
}

/**
 * The single most distinctive token (longest ≈ the brand). Gating a fuzzy match
 * on the whole phrase floods results — extra words like "double"/"cask" match
 * half the catalog — so only the brand gates and the rest merely rank. Same
 * reasoning as the competitor search (db/051).
 *
 * Tokens under 3 characters are ignored, so "a of" yields "".
 */
export function primaryToken(q: string): string {
  const tokens = q
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= 3);
  if (tokens.length === 0) return "";
  return tokens.reduce((a, b) => (b.length > a.length ? b : a));
}
```

- [ ] **Step 4: Rewrite the route**

Replace the whole of `src/app/api/products/search/route.ts` with:

```typescript
/**
 * GET /api/products/search?q=макалан — lightweight product lookup for pickers
 * (the Video Studio product search, and the /catalog „Търси наш продукт" panel).
 * Matches name / SKU / brand, returns the fields those cards need plus
 * cloudcart_id, which the catalog panel needs to open PushModal.
 *
 * Catalog names are mostly Latin ("Macallan") while Bulgarian users type
 * cyrillic ("макалан") — naive transliteration won't bridge that (makalan ≠
 * macallan), so we reuse the matcher's curated brand-alias map.
 *
 * Matching goes through the pg_trgm RPC `products_search` (db/052) so typos
 * work, mirroring the competitor lookup (db/051). If that RPC is missing we
 * fall back to the old exact ILIKE — a search that is merely stricter is far
 * better than a search that 500s.
 */
import { NextResponse } from "next/server";
import { getProducts, type DrinkbringProduct } from "@/lib/products";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { aliasFor } from "@/lib/scrape/brand-aliases.mjs";
import { queryVariants, primaryToken } from "@/lib/product-search-query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RESULT_CAP = 12;
/** Same calibrated gate as the competitor search (db/051): below this, mac*
 *  lookalikes start outranking the real Macallan. */
const SIM_THRESHOLD = 0.4;

/** Shape the picker cards consume. Adding a field here is safe; renaming one
 *  breaks both the Video Studio picker and the catalog panel. */
function toCard(p: DrinkbringProduct) {
  return {
    cloudcart_id: p.cloudcart_id ?? null,
    sku: p.sku,
    name: p.name,
    category: p.category,
    brand_name: p.brand_name,
    description: p.description,
    price: p.price,
    // discount_price (db/037) drives the offer composer's −XX% preview + gate.
    // getProducts selects *, so it's present on the row even though the type omits it.
    discount_price: (p as { discount_price?: number | null }).discount_price ?? null,
    currency: p.currency,
    image: p.image,
    url: p.url,
  };
}

/** Fuzzy path (db/052). Returns null — not [] — when the RPC is unavailable, so
 *  the caller can tell "no matches" from "no migration" and fall back. */
async function fuzzySearch(q: string): Promise<DrinkbringProduct[] | null> {
  const primary = primaryToken(q);
  if (!primary) return null;
  const expanded = (aliasFor(primary)?.[0] as string | undefined) ?? "";
  try {
    const sb = await getSupabaseServerClient();
    const { data, error } = await sb.rpc("products_search", {
      p_q: primary,
      p_q2: expanded === primary ? "" : expanded,
      p_limit: RESULT_CAP,
      p_threshold: SIM_THRESHOLD,
    });
    if (error) {
      console.warn(`products_search RPC unavailable, using ILIKE: ${error.message}`);
      return null;
    }
    return (data ?? []) as DrinkbringProduct[];
  } catch (e) {
    console.warn(`products_search RPC threw, using ILIKE: ${(e as Error).message}`);
    return null;
  }
}

/** Exact-substring path — the pre-db/052 behaviour, kept as the fallback. */
async function ilikeSearch(q: string): Promise<DrinkbringProduct[]> {
  const out: DrinkbringProduct[] = [];
  const seen = new Set<string>();
  for (const variant of queryVariants(q)) {
    const { rows } = await getProducts({ search: variant, limit: RESULT_CAP });
    for (const p of rows) {
      const key = p.url ?? `${p.sku}-${p.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(p);
      if (out.length >= RESULT_CAP) return out;
    }
  }
  return out;
}

export async function GET(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim();
  if (q.length < 2 || q.length > 80) {
    return NextResponse.json({ ok: true, products: [] });
  }

  const fuzzy = await fuzzySearch(q);
  const rows = fuzzy ?? (await ilikeSearch(q));

  // A fuzzy hit list can still miss an exact substring the operator typed
  // (short brands below the token floor), so top up from ILIKE when thin.
  let merged = rows;
  if (fuzzy != null && fuzzy.length < 3) {
    const seen = new Set(fuzzy.map((p) => p.url ?? `${p.sku}-${p.name}`));
    for (const p of await ilikeSearch(q)) {
      const key = p.url ?? `${p.sku}-${p.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged = [...merged, p];
      if (merged.length >= RESULT_CAP) break;
    }
  }

  return NextResponse.json({
    ok: true,
    products: merged.slice(0, RESULT_CAP).map(toCard),
  });
}
```

- [ ] **Step 5: Run the test and watch it pass**

```bash
npx tsx --test scripts/_products-search.test.mts
```

Expected: PASS, 4/4.

- [ ] **Step 6: Typecheck and lint**

```bash
pnpm exec tsc --noEmit
pnpm exec eslint src/app/api/products/search/route.ts src/lib/product-search-query.ts
```

Expected: no errors. If `DrinkbringProduct` is not exported from `@/lib/products`, add `export` to its declaration in `src/lib/products.ts:22` as part of this task.

- [ ] **Step 7: Commit**

```bash
git add src/app/api/products/search/route.ts src/lib/product-search-query.ts scripts/_products-search.test.mts src/lib/products.ts
git commit -m "feat(catalog): product search returns cloudcart_id and matches fuzzily

cloudcart_id is what PushModal is keyed by, so without it a search result
cannot be opened for editing. Matching moves to the db/052 RPC with an ILIKE
fallback so a missing migration degrades instead of 500ing.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: `push/preview` stops refusing products with no AI description

Most already-live products were never AI-enriched. Today the route 409s on them,
so searching one up and pressing Прегледай errors — which would make Task 4's
panel look broken for the majority of the catalog.

**Files:**
- Modify: `src/app/api/cloudcart/push/preview/route.ts:57-62`

**Interfaces:**
- Consumes: nothing new.
- Produces: same JSON shape as today, except `ai_description` may now be `""`. Callers must treat empty as "no proposed text", never as "clear the description".

- [ ] **Step 1: Delete the 409 guard**

Replace lines 57-62:

```typescript
  if (!row.ai_description) {
    return NextResponse.json(
      { error: "no AI description for this product yet" },
      { status: 409 },
    );
  }
```

with:

```typescript
  // No AI text is NOT an error. Products that are already live were often never
  // enriched, and the operator must still be able to open them — to fix a photo,
  // a title, or a subheading without being forced to spend a description first.
  // "" means "nothing proposed"; the commit route skips the description PATCH
  // entirely rather than pushing an empty body.
```

- [ ] **Step 2: Return an empty string rather than null**

At the response object (currently `ai_description: row.ai_description`), change to:

```typescript
    ai_description: row.ai_description ?? "",
```

- [ ] **Step 3: Verify against a real un-enriched product**

Find one and confirm the route no longer 409s:

```bash
cd C:/Users/babas/.worktrees/drinkbring-catalog-search
node -e "
const fs=require('fs');
const env=Object.fromEntries(fs.readFileSync('.env','utf8').split(/\r?\n/).filter(l=>l&&!l.startsWith('#')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i).trim(), l.slice(i+1).trim()];}));
const url=env.NEXT_PUBLIC_SUPABASE_URL, key=env.SUPABASE_SERVICE_ROLE_KEY;
(async()=>{
  const r=await fetch(url+'/rest/v1/products?select=cloudcart_id,name&ai_description=is.null&cloudcart_id=not.is.null&limit=3',{headers:{apikey:key,Authorization:'Bearer '+key}});
  console.log('un-enriched sample:', await r.text());
})();
"
```

Note one `cloudcart_id` from the output. Start the dev server (`pnpm dev -p 3017`)
and POST to the route with a forged auth cookie using the existing helper:

```bash
MSYS_NO_PATHCONV=1 node --env-file=.env scripts/dev-api.mjs POST /api/cloudcart/push/preview '{"cloudcart_id":<ID>}'
```

Expected: HTTP 200 with `"ai_description": ""`, not HTTP 409. (Reminder from
the repo's notes: `.env` is CRLF and breaks `dev-api.mjs`'s own parser — pre-export
the vars CR-stripped if it fails to find them.)

- [ ] **Step 4: Typecheck and commit**

```bash
pnpm exec tsc --noEmit
git add src/app/api/cloudcart/push/preview/route.ts
git commit -m "fix(catalog): preview opens products that have no AI description

Already-live products were mostly never enriched, and the 409 made them
impossible to open — so a bad photo or title on a live product could not be
fixed from the dashboard at all. Empty text now means 'nothing proposed'.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: „Търси наш продукт" panel

**Milestone:** after this task, a worker can search any product and open it in
Прегледай to edit its text. Images come in Tasks 5-8.

**Files:**
- Create: `src/components/catalog/product-lookup.tsx`
- Modify: `src/app/(dashboard)/catalog/page.tsx` (mount it under `<CompetitorPriceLookup />`)

**Interfaces:**
- Consumes: `GET /api/products/search` from Task 2 (`cloudcart_id` field); `PushModal` from `@/components/catalog/push-modal` (props: `queue: PushQueueItem[]`, `index: number`, `liveEnabled: boolean`, `onNavigate: (i: number) => void`, `onClose: () => void`); `productInitials` / `productTint` from `@/lib/product-thumb`; `eur` from `@/lib/format`.
- Produces: `<ProductLookup liveEnabled={boolean} />`.

- [ ] **Step 1: Create the component**

```tsx
"use client";

/**
 * „Търси наш продукт" — the catalog page's search over OUR OWN catalog, the
 * twin of CompetitorPriceLookup directly above it. A worker types any bottle,
 * gets matching DrinkBring products, and clicks Прегледай to open the same
 * review panel the table rows open.
 *
 * This is the ONLY way to reach a product that is already live: the three stage
 * queues all read products_pending_push, and rows leave that view the moment
 * they are pushed. Talks to GET /api/products/search.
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
import { Button } from "@/components/ui/button";
import { productInitials, productTint } from "@/lib/product-thumb";
import { eur } from "@/lib/format";
import { PushModal, type PushQueueItem } from "@/components/catalog/push-modal";

type FoundProduct = {
  cloudcart_id: number | null;
  sku: string | null;
  name: string;
  category: string | null;
  price: number | null;
  image: string | null;
  url: string | null;
};

const MIN_CHARS = 2;
const DEBOUNCE_MS = 250;

/** One result row: thumb, name, code/category/price, and the button that opens
 *  the review panel. Products with no cloudcart_id cannot be opened (they only
 *  exist in a sheet import), so the button is replaced by a quiet note. */
function ResultRow({
  product,
  onOpen,
}: {
  product: FoundProduct;
  onOpen: () => void;
}) {
  const [imgFailed, setImgFailed] = React.useState(false);
  return (
    <div className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-surface-2/60">
      <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-md bg-white">
        {product.image && !imgFailed ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={product.image}
            alt=""
            aria-hidden
            loading="lazy"
            onError={() => setImgFailed(true)}
            className="max-h-full max-w-full object-contain"
          />
        ) : (
          <span
            aria-hidden
            style={{ background: productTint(product.name) }}
            className="grid size-10 place-items-center text-[11px] font-semibold text-white"
          >
            {productInitials(product.name)}
          </span>
        )}
      </span>

      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-cream">{product.name}</p>
        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-cream-faint">
          {product.sku ? <span className="mono-num">Код {product.sku}</span> : null}
          {product.category ? <span>· {product.category}</span> : null}
          {product.price != null ? (
            <span className="text-brass tabular-nums">· {eur(product.price)}</span>
          ) : null}
        </div>
      </div>

      {product.cloudcart_id != null ? (
        <Button size="sm" variant="secondary" className="shrink-0" onClick={onOpen}>
          <Icons.eye /> Прегледай
        </Button>
      ) : (
        <span className="shrink-0 text-[11px] text-cream-faint">още не е в магазина</span>
      )}
    </div>
  );
}

export function ProductLookup({ liveEnabled }: { liveEnabled: boolean }) {
  const [query, setQuery] = React.useState("");
  const [products, setProducts] = React.useState<FoundProduct[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState(false);
  const [searched, setSearched] = React.useState<string | null>(null);
  const [openIndex, setOpenIndex] = React.useState<number | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);

  const reset = React.useCallback(() => {
    abortRef.current?.abort();
    setProducts([]);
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
          `/api/products/search?q=${encodeURIComponent(term)}`,
          { signal: ctrl.signal },
        );
        if (!res.ok) throw new Error(String(res.status));
        const json = (await res.json()) as { ok: boolean; products: FoundProduct[] };
        if (ctrl.signal.aborted) return;
        setProducts(json.products ?? []);
        setSearched(term);
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setError(true);
        setProducts([]);
        setSearched(term);
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    },
    [reset],
  );

  // Debounced as the worker types; the decision runs inside the timeout so
  // clearing a short query never calls setState synchronously during the effect.
  React.useEffect(() => {
    const term = query.trim();
    const id = setTimeout(() => {
      if (term.length < MIN_CHARS) reset();
      else runSearch(term);
    }, DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [query, runSearch, reset]);

  // Only openable products form the modal queue, so ‹ › walk real targets.
  const queue: PushQueueItem[] = React.useMemo(
    () =>
      products
        .filter((p) => p.cloudcart_id != null)
        .map((p) => ({
          cloudcart_id: p.cloudcart_id as number,
          name: p.name,
          url: p.url ?? "",
        })),
    [products],
  );

  const openProduct = (p: FoundProduct) => {
    const i = queue.findIndex((q) => q.cloudcart_id === p.cloudcart_id);
    if (i >= 0) setOpenIndex(i);
  };

  return (
    <>
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Търси наш продукт</CardTitle>
            <CardDescription>
              Намери всеки продукт от магазина, отвори го и промени заглавието,
              описанието или снимките. Работи и за продукти, които вече са качени.
            </CardDescription>
          </div>
          <Icons.search className="size-5 text-brass" />
        </CardHeader>

        <CardContent className="space-y-3">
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
                aria-label="Търси продукт от нашия каталог"
                placeholder="Търси наш продукт… напр. Macallan 12"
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
            {searched == null && !loading ? (
              <p className="text-xs text-cream-faint">
                Въведи име или код, за да отвориш продукт за редакция.
              </p>
            ) : null}

            {loading && products.length === 0 ? (
              <div className="flex items-center gap-2 py-4 text-xs text-cream-faint">
                <Icons.loader className="size-4 animate-spin" />
                Търсене…
              </div>
            ) : null}

            {error && !loading ? (
              <p className="py-3 text-xs text-warning">Възникна грешка. Опитай пак.</p>
            ) : null}

            {!loading && !error && searched != null && products.length === 0 ? (
              <p className="py-3 text-xs text-cream-faint">
                Няма наш продукт за „{searched}“. Провери изписването или опитай
                само марката.
              </p>
            ) : null}

            {products.length > 0 ? (
              <div className="divide-y divide-line/60 overflow-hidden rounded-md border border-line/60">
                {products.map((p) => (
                  <ResultRow
                    key={p.cloudcart_id ?? `${p.sku}-${p.name}`}
                    product={p}
                    onOpen={() => openProduct(p)}
                  />
                ))}
              </div>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {openIndex != null && queue[openIndex] ? (
        <PushModal
          queue={queue}
          index={openIndex}
          liveEnabled={liveEnabled}
          onNavigate={(i) => setOpenIndex(i)}
          onClose={() => setOpenIndex(null)}
        />
      ) : null}
    </>
  );
}
```

- [ ] **Step 2: Mount it on the catalog page**

In `src/app/(dashboard)/catalog/page.tsx`, add the import beside the existing
`CompetitorPriceLookup` import:

```typescript
import { ProductLookup } from "@/components/catalog/product-lookup";
```

and render it immediately after `<CompetitorPriceLookup />`:

```tsx
      <CompetitorPriceLookup />

      {/* Our own catalog — the only way to reach a product that is already live
          (the three stage queues all read products_pending_push, and rows leave
          that view the moment they are pushed). */}
      <ProductLookup liveEnabled={liveEnabled} />
```

- [ ] **Step 3: Typecheck and lint**

```bash
pnpm exec tsc --noEmit
pnpm exec eslint src/components/catalog/product-lookup.tsx "src/app/(dashboard)/catalog/page.tsx"
```

Expected: no errors.

- [ ] **Step 4: Verify in the browser**

```bash
pnpm dev -p 3017
```

Open `http://localhost:3017/catalog`, log in, and check:
1. A „Търси наш продукт" card sits directly under „Провери цени при конкуренти".
2. Typing `macallan` lists our Macallan products with code, category, price.
3. Typing `makalan` **also** lists them (db/052 working through the route).
4. Clicking Прегледай opens the review modal for that product.
5. Opening a product with no AI description shows an empty Описание box rather
   than an error (Task 3 working).

- [ ] **Step 5: Commit**

```bash
git add src/components/catalog/product-lookup.tsx "src/app/(dashboard)/catalog/page.tsx"
git commit -m "feat(catalog): „Търси наш продукт\" panel opens any product for editing

Twin of the competitor lookup directly above it. Products that are already
live drop out of products_pending_push, so until now they were unreachable
from the dashboard; this is the way in.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: Web image candidates — library export and route

The picker needs a LIST of source photos. `findProductSourceImage()` collapses
the three engines to a single auto-picked URL behind a vision gate; here the
operator is the gate, so the list is returned raw.

**Files:**
- Modify: `src/lib/image-search.ts` (add one export near `findProductSourceImage`)
- Create: `src/app/api/catalog/image-candidates/route.ts`
- Create: `scripts/_image-candidates.test.mts`

**Interfaces:**
- Consumes: the module-private `ddgProductCandidates`, `bingCandidates`, `serpApiCandidates` (all `(query: string) => Promise<string[]>`), already defined in `src/lib/image-search.ts`.
- Produces:
  - `findProductImageCandidates(productName: string, category?: string | null): Promise<string[]>` — deduped, ordered, capped at 12, `[]` on total failure (never throws).
  - `GET /api/catalog/image-candidates?q=<name>&category=<cat>` → `{ ok: true, images: string[] }`.

- [ ] **Step 1: Write the failing test**

Create `scripts/_image-candidates.test.mts`:

```typescript
/**
 * Unit test for the candidate merge. The engines themselves hit the network and
 * are not under test — mergeCandidates is the pure part, and it is what must
 * never throw, never duplicate, and never exceed the cap.
 *
 * Run: npx tsx --test scripts/_image-candidates.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeCandidates, CANDIDATE_CAP } from "../src/lib/image-search.ts";

test("dedupes across engines, preserving first-seen order", () => {
  const out = mergeCandidates([
    ["a", "b"],
    ["b", "c"],
    ["a", "d"],
  ]);
  assert.deepEqual(out, ["a", "b", "c", "d"]);
});

test("caps the merged list", () => {
  const many = Array.from({ length: 40 }, (_, i) => `u${i}`);
  assert.equal(mergeCandidates([many]).length, CANDIDATE_CAP);
});

test("skips empty and non-http entries", () => {
  const out = mergeCandidates([["", "data:image/png;base64,xx", "https://x/y.jpg"]]);
  assert.deepEqual(out, ["https://x/y.jpg"]);
});

test("returns [] when every engine came back empty", () => {
  assert.deepEqual(mergeCandidates([[], [], []]), []);
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx tsx --test scripts/_image-candidates.test.mts
```

Expected: FAIL — `mergeCandidates` / `CANDIDATE_CAP` are not exported.

- [ ] **Step 3: Add the exports to `src/lib/image-search.ts`**

Insert immediately after `findProductSourceImage` (i.e. after line 438):

```typescript
/** How many source-photo options the picker shows. Two rows of six. */
export const CANDIDATE_CAP = 12;

/** Flatten per-engine candidate lists into one deduped, capped, http(s)-only
 *  list, preserving engine order (DDG first, then Bing, then SerpAPI). Pure —
 *  the network lives in the engines. */
export function mergeCandidates(lists: string[][]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    for (const u of list) {
      if (!u || !/^https?:\/\//i.test(u)) continue;
      if (seen.has(u)) continue;
      seen.add(u);
      out.push(u);
      if (out.length >= CANDIDATE_CAP) return out;
    }
  }
  return out;
}

/**
 * Source-photo OPTIONS for the operator to choose from — the picker's backend.
 *
 * Deliberately has NO vision gate, unlike findProductSourceImage: there the
 * machine picks blind and the gate is the only thing standing between a bad
 * search result and the storefront, so it must fail closed. Here the operator
 * looks at the grid and picks, which is a stronger check than the gate and
 * costs nothing.
 *
 * Never throws: a blocked or broken engine contributes [] and the others still
 * answer. On Vercel DuckDuckGo is datacenter-blocked, so results come from Bing
 * and (when SERPAPI_API_KEY is set) SerpAPI.
 */
export async function findProductImageCandidates(
  productName: string,
  category?: string | null,
): Promise<string[]> {
  const name = productName.trim();
  if (!name) return [];
  const cat = category?.toLowerCase() ?? "";
  const noun =
    cat.includes("вино") || cat.includes("wine")
      ? "wine bottle"
      : cat.includes("бира") || cat.includes("beer")
        ? "beer bottle"
        : "bottle";
  const query = `${name} ${noun} white background`;

  const lists = await Promise.all(
    [ddgProductCandidates, bingCandidates, serpApiCandidates].map(async (engine) => {
      try {
        return await engine(query);
      } catch {
        return [];
      }
    }),
  );
  return mergeCandidates(lists);
}
```

- [ ] **Step 4: Run the test and watch it pass**

```bash
npx tsx --test scripts/_image-candidates.test.mts
```

Expected: PASS, 4/4.

- [ ] **Step 5: Create the route**

`src/app/api/catalog/image-candidates/route.ts`:

```typescript
/**
 * GET /api/catalog/image-candidates?q=Macallan%2012&category=Уиски
 *
 * Source-photo options for the СНИМКИ picker in the review panel. Read-only:
 * searches the web image engines and returns URLs. Nothing is fetched, stored,
 * re-hosted or billed here — that happens later, only for the one the operator
 * picks, in /api/catalog/generate-images.
 *
 * Returns { ok: true, images: [] } rather than an error when every engine comes
 * back empty, so the UI can show "paste a URL instead" rather than a failure.
 */
import { NextResponse } from "next/server";
import { findProductImageCandidates } from "@/lib/image-search";
import { getAuthUser, unauthorized } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Three engines, sequential fallbacks inside each — well under a minute, but
// SerpAPI on a cold path can be slow.
export const maxDuration = 60;

export async function GET(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const category = url.searchParams.get("category");
  if (q.length < 2 || q.length > 120) {
    return NextResponse.json({ ok: true, images: [] });
  }
  const images = await findProductImageCandidates(q, category);
  return NextResponse.json({ ok: true, images });
}
```

- [ ] **Step 6: Verify it returns real URLs**

```bash
pnpm dev -p 3017
MSYS_NO_PATHCONV=1 node --env-file=.env scripts/dev-api.mjs GET "/api/catalog/image-candidates?q=Macallan%2012&category=Уиски"
```

Expected: HTTP 200, `images` is a non-empty array of `https://…` URLs. (Locally
DuckDuckGo answers; if the array is empty, confirm `SERPAPI_API_KEY` is present
in `.env` — an empty array is a valid response, not a crash.)

- [ ] **Step 7: Typecheck, lint, commit**

```bash
pnpm exec tsc --noEmit
pnpm exec eslint src/lib/image-search.ts src/app/api/catalog/image-candidates/route.ts
git add src/lib/image-search.ts src/app/api/catalog/image-candidates/route.ts scripts/_image-candidates.test.mts
git commit -m "feat(catalog): expose web image candidates for an operator-picked source

findProductSourceImage auto-picks behind a vision gate; this returns the list
instead, because the operator looking at the grid IS the gate. That removes
the failure mode that put a château on a wine's studio slide.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 6: CloudCart image list / delete / main-image

**Files:**
- Modify: `src/lib/cloudcart.ts` (add two functions after `attachProductImages`, ~line 711; extend `patchProductDescription` at line 381)

**Interfaces:**
- Consumes: module-private `env()`, `authHeaders()`, `awaitSlot()`, `parseHeaders()`, `sleep()` — all already in the file.
- Produces:
  - `listProductImages(productId: number): Promise<Array<{ id: number; src: string }>>`
  - `deleteProductImages(ids: number[]): Promise<{ deleted: number; errors: string[] }>`
  - `patchProductDescription(id, newDescription: string | null, opts?: { name?, shortDescription?, seoDescription?, imageId? })` — **`newDescription` is now nullable**, and `null` means "do not touch the description attribute".

- [ ] **Step 1: Make the description nullable and add `imageId`**

In `src/lib/cloudcart.ts`, replace the signature and attribute-building block at
lines 381-392:

```typescript
export async function patchProductDescription(
  id: string | number,
  newDescription: string,
  opts?: { name?: string; shortDescription?: string; seoDescription?: string },
): Promise<{ status: number; body: unknown }> {
  const e = env();
  const attributes: Record<string, string> = { description: newDescription };
  if (opts?.name) attributes.name = opts.name;
  if (opts?.shortDescription) {
    attributes.short_description = toShortDescriptionHtml(opts.shortDescription);
  }
  if (opts?.seoDescription) attributes.seo_description = opts.seoDescription;
```

with:

```typescript
/**
 * PATCH one product's copy fields.
 *
 * `newDescription: null` means "leave the description alone" — needed by the
 * images-only push, where the operator changed photos and nothing else. Passing
 * "" would WIPE the shop's description, which is the opposite of the intent.
 */
export async function patchProductDescription(
  id: string | number,
  newDescription: string | null,
  opts?: {
    name?: string;
    shortDescription?: string;
    seoDescription?: string;
    /** CloudCart id of the image to make the product's main photo. */
    imageId?: number;
  },
): Promise<{ status: number; body: unknown }> {
  const e = env();
  const attributes: Record<string, string | number> = {};
  if (newDescription != null) attributes.description = newDescription;
  if (opts?.name) attributes.name = opts.name;
  if (opts?.shortDescription) {
    attributes.short_description = toShortDescriptionHtml(opts.shortDescription);
  }
  if (opts?.seoDescription) attributes.seo_description = opts.seoDescription;
  if (opts?.imageId != null) attributes.image_id = opts.imageId;
```

- [ ] **Step 2: Add the two image functions**

Append after `attachProductImages` ends (line 711):

```typescript
/**
 * Every photo currently attached to a product, oldest first.
 *
 * `GET /images?filter[parent_id]=<id>` — verified against the live API
 * 2026-07-22 (product 5103 → 3 records). Used to snapshot what an image
 * replacement is about to destroy, so the URLs can be written to the audit log.
 *
 * Returns [] on any failure: callers treat "couldn't list" as "nothing to
 * delete", which fails SAFE (new photos attach, old ones survive) rather than
 * blowing up a push.
 */
export async function listProductImages(
  productId: number,
): Promise<Array<{ id: number; src: string }>> {
  const e = env();
  try {
    await awaitSlot();
    const res = await fetch(
      `${e.base}/images?filter[parent_id]=${productId}&page[size]=100`,
      { headers: authHeaders(e.key) },
    );
    parseHeaders(res.headers);
    if (!res.ok) return [];
    const body = (await res.json()) as {
      data?: Array<{ id?: string; attributes?: { src?: string } }>;
    };
    return (body.data ?? [])
      .map((r) => ({ id: Number(r.id), src: r.attributes?.src ?? "" }))
      .filter((r) => Number.isFinite(r.id));
  } catch {
    return [];
  }
}

/**
 * Delete photos by CloudCart image id. `DELETE /images/{id}` — verified routed
 * on the live API 2026-07-22 (a bogus id answers 404 "does not exist", not 405).
 *
 * Fail-soft per image, matching attachProductImages: one stubborn photo is
 * collected into `errors` and the rest still go.
 */
export async function deleteProductImages(
  ids: number[],
): Promise<{ deleted: number; errors: string[] }> {
  const e = env();
  const out = { deleted: 0, errors: [] as string[] };
  for (const id of ids) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      await awaitSlot();
      const res = await fetch(`${e.base}/images/${id}`, {
        method: "DELETE",
        headers: authHeaders(e.key),
      });
      parseHeaders(res.headers);
      if (res.status === 429 && attempt < 3) {
        const wait = Number(res.headers.get("retry-after") ?? "30");
        await sleep((wait + 1) * 1000);
        continue;
      }
      // 404 counts as deleted — the goal state (that photo is gone) holds.
      if ((res.status >= 200 && res.status < 300) || res.status === 404) {
        out.deleted += 1;
      } else {
        out.errors.push(`изображение ${id}: HTTP ${res.status}`);
      }
      break;
    }
  }
  return out;
}
```

- [ ] **Step 3: Typecheck — the nullable change must not break the existing caller**

```bash
pnpm exec tsc --noEmit
```

Expected: no errors. `src/app/api/cloudcart/push/commit/route.ts:255` passes a
`string`, which still satisfies `string | null`.

- [ ] **Step 4: Verify list + delete against a scratch product**

⚠️ **Never run this against a real product.** There is a scratch row in the
catalog — `cloudcart_id 8542`, name `ZZ IMG PROBE — DELETE ME` — created by
earlier image work; confirm it is still a probe row before using it, or create
your own via the catalog create flow.

```bash
cd C:/Users/babas/.worktrees/drinkbring-catalog-search
node -e "
const fs=require('fs');
const env=Object.fromEntries(fs.readFileSync('.env','utf8').split(/\r?\n/).filter(l=>l&&!l.startsWith('#')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i).trim(), l.slice(i+1).trim()];}));
const base=env.CLOUDCART_API_BASE, key=env.CLOUDCART_API_KEY;
const H={'X-CloudCart-ApiKey':key,'Accept':'application/vnd.api+json'};
(async()=>{
  const PID=8542;
  const r=await fetch(base+'/images?filter[parent_id]='+PID+'&page[size]=100',{headers:H});
  const j=await r.json();
  console.log('listed', (j.data||[]).length, 'images:', (j.data||[]).map(d=>d.id).join(','));
})();
"
```

Expected: prints the probe product's image ids. Then exercise the real helpers
through the push route in Task 7 rather than deleting by hand here.

- [ ] **Step 5: Commit**

```bash
git add src/lib/cloudcart.ts
git commit -m "feat(cloudcart): list and delete product images, set the main photo

Needed to REPLACE a product's photos rather than pile new ones on top.
patchProductDescription's description becomes nullable so an images-only
push cannot wipe the shop's text by passing an empty string.

DELETE /images/{id} and GET /images?filter[parent_id] both verified against
the live API before relying on them.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 7: `push/commit` replaces images

**Files:**
- Modify: `src/app/api/cloudcart/push/commit/route.ts`

**Interfaces:**
- Consumes: `listProductImages`, `deleteProductImages`, `attachProductImages`, `patchProductDescription` (nullable description + `imageId`) from Task 6.
- Produces: `POST /api/cloudcart/push/commit` accepts a new optional `images?: string[]` (display order: clean → brand → scene). Response gains `images_replaced?: { attached: number; deleted: number; warnings: string[] }`. When `text` is empty **and** `images` is non-empty, the description/subheading/title PATCH is skipped entirely.

- [ ] **Step 1: Accept images and relax the text-required guard**

Add to `PushBody` (after `previous_seen`):

```typescript
  /** Generated slide URLs to REPLACE the product's photos with, in display
   *  order ([clean, brand, scene]). Absent/empty means "don't touch photos". */
  images?: string[];
```

Replace the text guard at lines 68-71:

```typescript
  const rawText = (body.text ?? "").trim();
  if (rawText.length === 0) {
    return NextResponse.json({ error: "text required" }, { status: 400 });
  }
```

with:

```typescript
  const rawText = (body.text ?? "").trim();
  const images = (Array.isArray(body.images) ? body.images : []).filter(
    (u): u is string => typeof u === "string" && /^https?:\/\//i.test(u),
  );
  // Either copy or photos must be changing. An images-only push is the normal
  // case for an already-live product that was never AI-enriched (its Описание
  // box is legitimately empty) — see push/preview.
  if (rawText.length === 0 && images.length === 0) {
    return NextResponse.json(
      { error: "text or images required" },
      { status: 400 },
    );
  }
```

- [ ] **Step 2: Make the sanitisation and empty-check tolerate no-text**

Replace lines 80-87:

```typescript
  // Sanitize BEFORE confirming so what we log is what we'd actually send.
  const text = sanitizeHtml(rawText);
  if (text.length === 0) {
    return NextResponse.json(
      { error: "text was empty after HTML sanitisation" },
      { status: 400 },
    );
  }
```

with:

```typescript
  // Sanitize BEFORE confirming so what we log is what we'd actually send.
  // "" here means "no copy change" (images-only push), NOT "clear the text".
  const text = rawText.length > 0 ? sanitizeHtml(rawText) : "";
  if (rawText.length > 0 && text.length === 0) {
    return NextResponse.json(
      { error: "text was empty after HTML sanitisation" },
      { status: 400 },
    );
  }
```

- [ ] **Step 3: Skip the preview-proof when no copy is changing**

The preview-proof compares the shop's description to what the operator saw. It
is meaningless for an images-only push and would block one. Replace the block at
lines 201-219's opening condition:

```typescript
  if (typeof body.previous_seen !== "string") {
```

with:

```typescript
  // Copy-change pushes must prove they were approved against the CURRENT shop
  // text. An images-only push changes no text, so there is nothing to race.
  const changesCopy = text.length > 0;
  if (changesCopy && typeof body.previous_seen !== "string") {
```

and the following comparison condition:

```typescript
  if (
    normalizeForCompare(sanitizeHtml(previousText ?? "")) !==
    normalizeForCompare(body.previous_seen)
  ) {
```

with:

```typescript
  if (
    changesCopy &&
    normalizeForCompare(sanitizeHtml(previousText ?? "")) !==
      normalizeForCompare(body.previous_seen ?? "")
  ) {
```

- [ ] **Step 4: Replace the images inside the live PATCH path**

Replace the `try` block body at lines 233-266 (from `const aiMeta = await …`
through the `catch`) with:

```typescript
  let imagesReplaced: { attached: number; deleted: number; warnings: string[] } | null = null;
  try {
    // ── Photos ────────────────────────────────────────────────────────────
    // Order matters and is not negotiable: snapshot, attach, and only then
    // delete. A partial attach must never leave the product with no photos.
    let newMainImageId: number | undefined;
    if (images.length > 0) {
      const warnings: string[] = [];
      const before = await listProductImages(ccId);
      const att = await attachProductImages(ccId, images);
      if (att.attached < att.total) {
        warnings.push(`качени ${att.attached}/${att.total}${att.errors[0] ? ` (${att.errors[0]})` : ""}`);
      }
      newMainImageId = att.mainImageId ?? undefined;

      let deleted = 0;
      if (att.attached === att.total && before.length > 0) {
        const del = await deleteProductImages(before.map((i) => i.id));
        deleted = del.deleted;
        warnings.push(...del.errors);
      } else if (before.length > 0) {
        // Attach was partial — keep the old photos. Better a product with a
        // mixed gallery than one with none.
        warnings.push("старите снимки са запазени, защото качването не мина изцяло");
      }
      imagesReplaced = { attached: att.attached, deleted, warnings };
      // Audit trail: the URLs we just destroyed, so a mistake is recoverable.
      await logActivity({
        action: "product.images.replace",
        entityType: "product",
        entityId: ccId,
        summary: "Снимки на продукт",
        mode: "на живо",
        status: att.attached > 0 ? "pushed" : "failed",
        metadata: {
          cloudcart_id: ccId,
          replaced_images: before.map((i) => i.src),
          new_images: images,
          deleted,
          warnings,
        },
      });
    }

    // ── Copy ──────────────────────────────────────────────────────────────
    // Meta for the text we're actually pushing, so it stays in sync and heals
    // legacy ones product by product. Written by the model rather than sliced
    // off the first 160 chars, which produced metas that stopped mid-sentence;
    // falls back to that truncation if the call fails, so a push never can.
    // Skipped entirely on an images-only push — no new text, no new meta.
    let aiMeta: string | null = null;
    if (changesCopy) {
      aiMeta = await generateSeoDescription({
        name: nameToPush ?? previousName ?? "",
        text,
      });
      if (aiMeta) {
        const charge = costOf("product.seo");
        // Recorded, not gated: the meta is a side-effect of a push the operator
        // already committed to, and it degrades to truncation on its own.
        await recordUsage({
          action: "product.seo",
          credits: charge.credits,
          rawUsd: charge.rawUsd,
          rawEur: charge.rawEur,
          entityType: "product",
          entityLabel: nameToPush ?? previousName ?? String(ccId),
        });
      }
    }

    // One PATCH carries whatever actually changed. `null` description leaves
    // the shop's text alone — passing "" would wipe it.
    const res = await patchProductDescription(ccId, changesCopy ? text : null, {
      name: nameToPush,
      shortDescription: changesCopy ? (subheading ?? undefined) : undefined,
      seoDescription: changesCopy ? (aiMeta ?? toMetaDescription(text)) : undefined,
      imageId: newMainImageId,
    });
    httpStatus = res.status;
    if (res.status < 200 || res.status >= 300) {
      errorMessage = `CloudCart ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`;
    }
  } catch (e) {
    errorMessage = (e as Error).message.slice(0, 300);
  }
```

- [ ] **Step 5: Import the new functions and return the image outcome**

Update the import on line 23:

```typescript
import {
  getProduct,
  patchProductDescription,
  toMetaDescription,
  listProductImages,
  deleteProductImages,
  attachProductImages,
} from "@/lib/cloudcart";
```

and add to the final `NextResponse.json` payload (after `pushed_title`):

```typescript
      images_replaced: imagesReplaced,
```

- [ ] **Step 6: Typecheck and lint**

```bash
pnpm exec tsc --noEmit
pnpm exec eslint src/app/api/cloudcart/push/commit/route.ts
```

Expected: no errors.

- [ ] **Step 7: Verify the replace end to end against the scratch product**

With live mode ON and the dev server running, push two images to the probe
product and confirm the old ones are gone and the main photo points at the new
one:

```bash
MSYS_NO_PATHCONV=1 node --env-file=.env scripts/dev-api.mjs POST /api/cloudcart/push/commit '{"cloudcart_id":8542,"text":"","images":["https://upload.wikimedia.org/wikipedia/commons/thumb/4/47/PNG_transparency_demonstration_1.png/280px-PNG_transparency_demonstration_1.png"],"confirmed":true,"dry_run":false}'
```

Expected: HTTP 200, `images_replaced.attached === 1`, and `deleted` equal to the
image count seen in Task 6 Step 4.

Then confirm the end state — old photos gone, and `image_id` pointing at the
surviving image rather than at a deleted one. **This is the check that catches
the dead-main-photo failure this task exists to prevent:**

```bash
node -e "
const fs=require('fs');
const env=Object.fromEntries(fs.readFileSync('.env','utf8').split(/\r?\n/).filter(l=>l&&!l.startsWith('#')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i).trim(), l.slice(i+1).trim()];}));
const base=env.CLOUDCART_API_BASE, key=env.CLOUDCART_API_KEY;
const H={'X-CloudCart-ApiKey':key,'Accept':'application/vnd.api+json'};
(async()=>{
  const PID=8542;
  const imgs=await (await fetch(base+'/images?filter[parent_id]='+PID+'&page[size]=100',{headers:H})).json();
  const ids=(imgs.data||[]).map(d=>Number(d.id));
  console.log('remaining images:', ids.join(',') || '(none)');
  const prod=await (await fetch(base+'/products/'+PID,{headers:H})).json();
  const mainId=Number(prod.data.attributes.image_id);
  console.log('product image_id:', mainId);
  console.log(ids.length===1 ? 'OK: exactly one image left' : 'FAIL: expected exactly 1 image');
  console.log(ids.includes(mainId) ? 'OK: main photo points at a LIVE image' : 'FAIL: main photo points at a DELETED image');
})();
"
```

Expected: both lines print `OK`.

- [ ] **Step 8: Commit**

```bash
git add src/app/api/cloudcart/push/commit/route.ts
git commit -m "feat(catalog): push replaces a product's photos, and allows images-only

Snapshot, attach, then delete — deletion gated on a FULL attach so a partial
upload can never leave a product with no photos. The new main image is set
explicitly rather than trusting sort_order 1 to steal image_id, which is only
documented behaviour for products that had no photos to begin with.

Old URLs go to the activity log so a mistaken replace is recoverable.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 8: СНИМКИ section in the review panel

**Milestone:** the feature is complete after this task.

**Files:**
- Modify: `src/components/catalog/push-modal.tsx`

**Interfaces:**
- Consumes: `GET /api/catalog/image-candidates` (Task 5); `POST /api/catalog/generate-images` with `{ product: { name, sku, category }, productId, slides, sourceRef }` → `{ ok, slides?: { clean?, scene?, brand? }, refUsed?, warnings?, error? }`; `POST /api/cloudcart/push/commit` with the new `images` field (Task 7).
- Produces: nothing consumed by later tasks.

- [ ] **Step 1: Add state for the picker**

Inside `PushModal`, after the `hint` state (line 157):

```typescript
  // ── СНИМКИ ────────────────────────────────────────────────────────────────
  // Source-photo search: what the operator typed, the grid of candidates, and
  // the one they picked (or pasted). The picked URL is the `sourceRef` handed
  // to the generator; empty means "let the pipeline search", which is the old
  // blind behaviour and is only a fallback.
  const [photoQuery, setPhotoQuery] = React.useState("");
  const [candidates, setCandidates] = React.useState<string[]>([]);
  const [candidatesLoading, setCandidatesLoading] = React.useState(false);
  const [candidatesSearched, setCandidatesSearched] = React.useState(false);
  const [sourceRef, setSourceRef] = React.useState("");
  // Generated slides, in the order they will be pushed: clean → brand → scene.
  const [slides, setSlides] = React.useState<string[]>([]);
  const [generating, setGenerating] = React.useState(false);
  const [imageError, setImageError] = React.useState<string | null>(null);
```

Add them to the per-product reset block (after `setHint("")`, line 178):

```typescript
    setPhotoQuery("");
    setCandidates([]);
    setCandidatesLoading(false);
    setCandidatesSearched(false);
    setSourceRef("");
    setSlides([]);
    setGenerating(false);
    setImageError(null);
```

- [ ] **Step 2: Prefill the photo query when the preview lands**

In the preview `useEffect`, right after `setEditedTitle(...)` (line 208):

```typescript
        // Seed the photo search with the product's own name — the operator can
        // refine it, but the common case is one click to search.
        setPhotoQuery(data.shop_name_live ?? data.name ?? "");
```

- [ ] **Step 3: Add the search and generate handlers**

After the `refine` function (line 367):

```typescript
  // Search the web for source-photo options. No AI spend and nothing stored —
  // this only lists URLs for the operator to look at.
  const searchPhotos = async () => {
    const q = photoQuery.trim();
    if (q.length < 2 || candidatesLoading) return;
    setCandidatesLoading(true);
    setImageError(null);
    try {
      const res = await fetch(
        `/api/catalog/image-candidates?q=${encodeURIComponent(q)}&category=${encodeURIComponent(preview?.category ?? "")}`,
      );
      const data = (await res.json()) as { ok: boolean; images?: string[] };
      setCandidates(data.images ?? []);
      setCandidatesSearched(true);
    } catch (e) {
      setImageError((e as Error).message);
    } finally {
      setCandidatesLoading(false);
    }
  };

  // Generate the three slides from the picked source. Fast slides (clean +
  // brand) first so something appears quickly, then the slow scene against the
  // SAME resolved source — mirrors what the sheet-review flow does.
  const generateImages = async () => {
    if (generating || !preview) return;
    setGenerating(true);
    setImageError(null);
    setSlides([]);
    const product = {
      name: editedTitle.trim() || preview.name,
      category: preview.category,
    };
    const call = async (payload: Record<string, unknown>) => {
      const res = await fetch("/api/catalog/generate-images", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        ok: boolean;
        slides?: Partial<Record<"clean" | "scene" | "brand", string>>;
        refUsed?: string;
        warnings?: string[];
        error?: string;
      };
      if (!data.ok && data.error) throw new Error(data.error);
      return data;
    };
    try {
      const ref = sourceRef.trim();
      const a = await call({
        product,
        productId: cloudcartId,
        slides: ["clean", "brand"],
        ...(ref ? { sourceRef: ref } : {}),
      });
      const got: string[] = [];
      if (a.slides?.clean) got.push(a.slides.clean);
      if (a.slides?.brand) got.push(a.slides.brand);
      setSlides(got);
      const b = await call({
        product,
        productId: cloudcartId,
        slides: ["scene"],
        sourceRef: a.refUsed,
      });
      if (b.slides?.scene) setSlides([...got, b.slides.scene]);
      const warn = [...(a.warnings ?? []), ...(b.warnings ?? [])];
      if (warn.length) setImageError(warn.join(" · "));
    } catch (e) {
      setImageError((e as Error).message);
    } finally {
      setGenerating(false);
    }
  };
```

- [ ] **Step 4: Send the slides with the commit**

In `callCommit`, add to the POST body (after `previous_seen`):

```typescript
          // Replaces the product's photos when non-empty; the server snapshots
          // and deletes the old ones only after these attach successfully.
          images: slides,
```

- [ ] **Step 5: Render the СНИМКИ section**

Insert immediately after the „Подобри с AI" block closes (line 751, before the
closing `</div>` of the `preview ?` branch):

```tsx
              {/* ── СНИМКИ: pick a source photo, generate the three slides ── */}
              <div className="space-y-2.5 rounded-lg border border-line bg-ink p-3">
                <div className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-cream-faint">
                  <Icons.sparkles className="size-3.5 text-brass" aria-hidden />
                  Снимки
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={photoQuery}
                    onChange={(e) => setPhotoQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        searchPhotos();
                      }
                    }}
                    placeholder="Търси снимка на бутилката…"
                    aria-label="Търси снимка на продукта в уеб"
                    className="h-9 min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-3 text-xs text-cream placeholder:text-cream-faint focus:border-brass focus:outline-none"
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    className="shrink-0"
                    onClick={searchPhotos}
                    disabled={candidatesLoading || photoQuery.trim().length < 2}
                  >
                    {candidatesLoading ? (
                      <Icons.loader className="animate-spin" />
                    ) : (
                      <Icons.search />
                    )}
                    Търси
                  </Button>
                </div>

                {candidates.length > 0 ? (
                  <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                    {candidates.map((u) => (
                      <button
                        key={u}
                        type="button"
                        onClick={() => setSourceRef(u)}
                        aria-pressed={sourceRef === u}
                        aria-label="Избери тази снимка като източник"
                        className={cn(
                          "relative aspect-square overflow-hidden rounded-md border bg-white transition",
                          sourceRef === u
                            ? "border-brass ring-2 ring-brass/30"
                            : "border-line hover:border-cream-faint",
                        )}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={u}
                          alt=""
                          aria-hidden
                          loading="lazy"
                          className="size-full object-contain p-1"
                        />
                        {sourceRef === u ? (
                          <span className="absolute right-1 top-1 grid size-4 place-items-center rounded-full bg-brass text-[9px] text-ink">
                            ✓
                          </span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                ) : candidatesSearched && !candidatesLoading ? (
                  <p className="text-[11px] text-cream-faint">
                    Нищо не намерихме в уеб. Постави адрес на снимка по-долу.
                  </p>
                ) : null}

                <input
                  type="url"
                  value={sourceRef}
                  onChange={(e) => setSourceRef(e.target.value)}
                  placeholder="или постави адрес на снимка (https://…)"
                  aria-label="Адрес на изходна снимка"
                  className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-xs text-cream placeholder:text-cream-faint focus:border-brass focus:outline-none"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={generateImages}
                    disabled={generating || busy}
                  >
                    {generating ? (
                      <Icons.loader className="animate-spin" />
                    ) : (
                      <Icons.sparkles />
                    )}
                    {generating ? "Правя снимките…" : "Генерирай 3 снимки"}
                  </Button>
                  {slides.length > 0 ? (
                    <span className="text-[11px] text-success">
                      {slides.length} готови, ще заменят старите при одобрение
                    </span>
                  ) : null}
                </div>

                {slides.length > 0 ? (
                  <div className="grid grid-cols-3 gap-2">
                    {slides.map((u) => (
                      <div
                        key={u}
                        className="aspect-square overflow-hidden rounded-md border border-line bg-white"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={u} alt="" aria-hidden className="size-full object-contain" />
                      </div>
                    ))}
                  </div>
                ) : null}

                {imageError ? (
                  <p className="text-[11px] text-danger">⚠ {imageError}</p>
                ) : (
                  <p className="text-[10px] leading-snug text-cream-faint">
                    Избери снимка, натисни „Генерирай“ и виж резултата. Старите
                    снимки се заменят чак когато одобриш.
                  </p>
                )}
              </div>
```

- [ ] **Step 6: Let images alone enable the approve button**

Replace `canAct` (line 394):

```typescript
  const canAct = !busy && !refining && editedText.trim().length > 0;
```

with:

```typescript
  // Copy actions ("Подобри с AI") still need text; approving needs EITHER new
  // copy or new photos, so an already-live product with no AI description can
  // be fixed photo-only.
  const canAct = !busy && !refining && editedText.trim().length > 0;
  const canApprove =
    !busy && !refining && !generating &&
    (editedText.trim().length > 0 || slides.length > 0);
```

and the footer approve button's `disabled` (line 809):

```typescript
              disabled={busy || refining || editedText.trim().length === 0}
```

with:

```typescript
              disabled={!canApprove}
```

- [ ] **Step 7: Typecheck and lint**

```bash
pnpm exec tsc --noEmit
pnpm exec eslint src/components/catalog/push-modal.tsx
```

Expected: no errors.

- [ ] **Step 8: Verify the whole flow in the browser**

```bash
pnpm dev -p 3017
```

On `/catalog`, with **live mode OFF** first:
1. Search a product in „Търси наш продукт", click Прегледай.
2. The СНИМКИ section shows, prefilled with the product name.
3. „Търси" fills a grid of web photos; clicking one marks it with a ✓.
4. „Генерирай 3 снимки" produces clean + brand, then scene.
5. With an empty Описание, the approve button is **enabled** once slides exist.
6. Approving in training mode reports a dry run and changes nothing in the shop.

Then repeat once with live mode ON against the scratch product only, and confirm
on drinkbring.com that its gallery holds exactly the new slides.

- [ ] **Step 9: Commit**

```bash
git add src/components/catalog/push-modal.tsx
git commit -m "feat(catalog): pick a source photo and regenerate slides in Прегледай

The image pipeline existed but was reachable only when creating a product.
The operator now searches for the bottle, picks the photo themselves (which
is a stronger check than the vision gate that failed open last week), and
the three slides replace the product's existing photos on approval.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 9: Delete the dead push panel and add the panel regression test

`src/components/catalog/push-panel.tsx` has had no importer since
`catalog-table.tsx` took over the Прегледай entry point. Left in place it is a
second copy of the review surface that every future change has to be applied to.

**Files:**
- Delete: `src/components/catalog/push-panel.tsx`
- Create: `scripts/_e2e-catalog-image-panel.mjs`

- [ ] **Step 1: Prove nothing imports it**

```bash
cd C:/Users/babas/.worktrees/drinkbring-catalog-search
grep -rn "push-panel\|PushPanel" src/ --include=*.ts --include=*.tsx
```

Expected: only matches inside `push-panel.tsx` itself and the comment in
`src/lib/product-thumb.ts` (which just records where the helper came from). If
anything else imports it, **stop and do not delete** — report it instead.

- [ ] **Step 2: Delete it and confirm the build still passes**

```bash
git rm src/components/catalog/push-panel.tsx
pnpm exec tsc --noEmit
```

Expected: no errors.

- [ ] **Step 3: Write the panel regression test**

Create `scripts/_e2e-catalog-image-panel.mjs`, modelled on the existing
`scripts/_e2e-review-panel.mjs` (read it first — it handles login retries,
because controlled inputs get wiped if a fill lands before hydration):

```javascript
/**
 * Cheap UI assertions for the СНИМКИ section — no AI spend, no CloudCart write.
 * Stubs /api/catalog/image-candidates and /api/catalog/generate-images at the
 * network layer so the panel renders real states without generating anything.
 *
 * Run against a running dev server:
 *   node --env-file=.env scripts/_e2e-catalog-image-panel.mjs 3017
 */
import { chromium } from "playwright";

const PORT = process.argv[2] ?? "3017";
const BASE = `http://localhost:${PORT}`;
const FAKE_IMG =
  "https://upload.wikimedia.org/wikipedia/commons/thumb/4/47/PNG_transparency_demonstration_1.png/280px-PNG_transparency_demonstration_1.png";

const assert = (cond, msg) => {
  if (!cond) {
    console.error(`❌ ${msg}`);
    process.exitCode = 1;
  } else {
    console.log(`✅ ${msg}`);
  }
};

const browser = await chromium.launch();
const page = await browser.newPage();

// Stub the two paid/slow endpoints.
await page.route("**/api/catalog/image-candidates**", (route) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ ok: true, images: [FAKE_IMG, FAKE_IMG + "?2"] }),
  }),
);
await page.route("**/api/catalog/generate-images**", (route) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      ok: true,
      slides: { clean: FAKE_IMG, brand: FAKE_IMG + "?b", scene: FAKE_IMG + "?s" },
      refUsed: FAKE_IMG,
      warnings: [],
    }),
  }),
);

// Log in (retry the fills — controlled inputs are wiped if filled pre-hydration).
await page.goto(`${BASE}/login`);
for (let i = 0; i < 5; i++) {
  await page.fill("#email", process.env.E2E_EMAIL ?? "");
  await page.fill("#password", process.env.E2E_PASSWORD ?? "");
  if ((await page.inputValue("#email")) !== "") break;
  await page.waitForTimeout(300);
}
await page.click('button[type="submit"]');
await page.waitForURL(/\/(catalog|$)/, { timeout: 30_000 });

await page.goto(`${BASE}/catalog`);
await page.fill('input[aria-label="Търси продукт от нашия каталог"]', "macallan");
await page.waitForSelector("text=Прегледай", { timeout: 20_000 });
await page.click("text=Прегледай");

await page.waitForSelector("text=Снимки", { timeout: 20_000 });
assert(true, "СНИМКИ section renders in the review panel");

await page.click('button:near(:text("Търси снимка"))');
await page.waitForSelector('button[aria-label="Избери тази снимка като източник"]');
const thumbs = await page.$$('button[aria-label="Избери тази снимка като източник"]');
assert(thumbs.length === 2, `candidate grid shows both stubbed photos (got ${thumbs.length})`);

await thumbs[0].click();
assert(
  (await thumbs[0].getAttribute("aria-pressed")) === "true",
  "clicking a candidate marks it as the source",
);

await page.click('button:has-text("Генерирай 3 снимки")');
await page.waitForSelector("text=готови, ще заменят старите", { timeout: 20_000 });
assert(true, "generated slides render and announce the replacement");

await browser.close();
console.log(process.exitCode ? "FAILED" : "ALL PASSED");
```

- [ ] **Step 4: Run it**

```bash
pnpm dev -p 3017   # in one shell
node --env-file=.env scripts/_e2e-catalog-image-panel.mjs 3017
```

Expected: `ALL PASSED`. If a selector misses, fix the selector — do not weaken
an assertion.

- [ ] **Step 5: Commit**

```bash
git add scripts/_e2e-catalog-image-panel.mjs
git commit -m "chore(catalog): drop the dead push panel, add a СНИМКИ panel test

push-panel.tsx has had no importer since catalog-table.tsx took over the
Прегледай entry point — a second copy of the review surface that every future
change would have to be applied to twice.

The test stubs the candidate and generate endpoints so it costs nothing.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Final verification

- [ ] `pnpm exec tsc --noEmit` — clean
- [ ] `pnpm exec eslint src/` — clean
- [ ] `pnpm build` — succeeds (note: a `next build` inside a temporary worktree has failed for unrelated reasons before; if it does, gate on a Vercel PREVIEW deploy instead)
- [ ] `npx tsx --test scripts/_products-search.test.mts scripts/_image-candidates.test.mts` — all pass
- [ ] `node --env-file=.env scripts/_e2e-catalog-image-panel.mjs 3017` — ALL PASSED
- [ ] One real product fixed end to end with live mode ON, verified on drinkbring.com
- [ ] `git log --oneline origin/main..HEAD` shows 9 focused commits
