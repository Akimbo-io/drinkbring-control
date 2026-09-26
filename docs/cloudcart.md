# CloudCart API — reference for DrinkBring

Probed live 2026-05-30 against DrinkBring's CloudCart shop. The key in `.env`
(`CLOUDCART_API_KEY`) is **active** and the shop's plan **includes API access**.

## Connection

| | |
|---|---|
| **Base URL** | `https://drinkbring.com/api/v2` |
| **Auth header** | `X-CloudCart-ApiKey: <key>` |
| **Content type** | `application/vnd.api+json` (JSON:API spec) |
| **Key location** | `https://drinkbring.com/admin/settings/api_keys` |
| **Failure modes** | `401 Unauthenticated` (wrong/missing key), `429` ("API rate limit exceeded. You do not have API access on your current plan") if plan is downgraded later |

The base URL is **the shop's storefront domain**, not `api.cloudcart.com` or
`drinkbring.cloudcart.net`. Those return 404 / "domain for sale" / 401 for the
wrong shop. The docs at `developers.cloudcart.com/2.0/overview` are
authoritative.

Smoke test:

```bash
curl -H "X-CloudCart-ApiKey: $CLOUDCART_API_KEY" \
     "https://drinkbring.com/api/v2/products?page%5Bsize%5D=1"
# → 200, meta.page.total = 3059
```

## Catalog scale on their side

Probed counts on 2026-05-30:

| Resource | Total in CloudCart | What we have in Supabase |
|---|--:|--:|
| `products`  | **3,059** | 492 |
| `categories` | ~140 | only those scraped |
| `vendors` (brands) | ~327 | only those scraped |
| `orders`    | (private — first page reachable) | 0 |
| `customers` | (private — first page reachable) | 0 |
| `webhooks`  | 0 configured | n/a |

**Our snapshot (492 products) is ~16% of their real catalog.** The drinkbring.com
HTML scraper missed a lot — likely products that only show in paginated category
pages or are hidden from the storefront sitemap. Pulling via the API gives us
the full set + structured data the scraper had to guess at (variants, vendor
IDs, image IDs, SEO fields, draft flag, etc).

## Endpoints we'll use

All paths are under `https://drinkbring.com/api/v2`.

### Products

| Method | Path | Use |
|---|---|---|
| `GET` | `/products` | Paginated list (use `?page[size]=200&page[number]=N`) |
| `GET` | `/products/{id}` | Full single product (with `?include=variant,image,category,vendor`) |
| `POST` | `/products` | Create new product |
| `PATCH` | `/products/{id}` | **Push AI description back to the shop** (target: `attributes.description`) |
| `DELETE` | `/products/{id}` | Remove (we will not use this) |
| `GET` | `/products/{id}/linked-products` | Cross-sells / "you might also like" |

Notable `attributes` on a product (real example from product `5103`):
`name`, `url_handle`, `description` (HTML), `short_description`, `description_title`,
`seo_title`, `seo_description`, `category_id`, `vendor_id`, `image_id`,
`price_from`, `price_to` (**both in euro cents — 3170 = 31.70 EUR**; the shop operates in EUR since Bulgaria's 2026 euro switch — orders API confirms `currency: EUR`),
`active` (`yes|no`), `is_hidden`, `draft`, `tracking`, `threshold`, `shipping`,
`new`, `sale`, `featured`, `date_added`, `date_modified`.

### Categories
`GET / GET-by-id / POST / PATCH / DELETE /categories`, plus
`POST /categories/{id}/properties` for per-category property definitions.

### Orders
`GET /orders`, `GET /orders/{id}`, `PATCH /orders/{id}`,
`POST /orders/{id}/fulfillment`, `DELETE /order-fulfillment/{id}`.

### Customers
`GET / GET-by-id / POST / PATCH / DELETE /customers`. Also addresses, tags,
groups under `/customer-...`.

### Vendors (= brands)
`GET / GET-by-id / POST / PATCH / DELETE /vendors`. NB: the API does **not**
have a `/brands` resource (returns 404) — what we call "brands" elsewhere is
modeled as vendors here.

### Webhooks
`GET / POST / PATCH / DELETE /webhooks`. Lets CloudCart push to us on events
instead of us polling — useful for order/inventory hooks.

### Other resources reachable but we don't need yet
images, variants, variant parameters/options, properties, stores, store-quantity,
discounts / discount-codes, customer groups / addresses (shipping & billing) /
tags, redirects, blog (posts/categories/tags/authors), subscribers (+ channels
/ tags), segments.

## Pagination, filtering, sorting (JSON:API conventions)

- `?page[size]=200&page[number]=1` — pagination
- `?filter[active]=yes` — equality filter on any attribute
- `?sort=-date_modified` — sort descending (leading `-`)
- `?include=image,vendor,category,variant` — sideload relationships into the
  response's `included` array (fewer round-trips)
- `?fields[products]=name,price_from,description` — sparse fieldsets

## What this unlocks for the dashboard

| Page / area | Before key | After key |
|---|---|---|
| `/catalog` total | 492 (snapshot) | **3,059 live** once a sync runs |
| AI description push to live shop | impossible | `PATCH /products/{id}` writes `attributes.description` |
| `/settings` CloudCart row | hardcoded `"pending"` | real `GET /products?page[size]=1` ping → `connected` / `error` |
| `/` "Чакат качване" stat tile | `—` placeholder | count of products with AI description not yet pushed to CloudCart |
| `/competitors` (price comparison) | needs the real prices | source of truth for our own prices is now the API, not the scraper |
| `/mail` order alerts | n/a | order webhook → row in `mail_messages` for Plamen |
| `/export` B2B leads | manual | high-value customers from `/customers` |
| Inventory & "Изчерпани" stats | from the scrape (stale) | live via `attributes.tracking` + variant stock |

## Integration plan (what we'll write next)

Phase 1 — read-only sync (no risk to client's shop):

1. `src/lib/cloudcart.ts` — typed REST client.
2. Migration adding to `products`:
   - `cloudcart_id bigint` (the CloudCart product PK)
   - `cloudcart_pushed_at timestamptz` (when we last sent ai_description)
   - `cloudcart_synced_at timestamptz` (when we last pulled their state)
   - `cloudcart_raw jsonb` (the full attributes blob — debugging + future
     enrichment without re-fetching)
3. `scripts/sync-cloudcart.mjs` — pull all 3,059 products into Supabase (paged
   200 at a time → 16 requests).
4. `/settings` row reads real status from a `GET /products?page[size]=1` ping.

Phase 2 — write-back (THIS IS THE FRINA WIN):

5. `/api/cloudcart/push` — find products where `ai_description IS NOT NULL`
   AND (`cloudcart_pushed_at IS NULL OR cloudcart_pushed_at < ai_enriched_at`),
   `PATCH /products/{id}` with the new description, record `cloudcart_pushed_at`.
6. **Dry-run mode required** — first run logs intended changes to a job table
   but does NOT call PATCH. Frina reviews diff side-by-side. Then `--commit`.
7. Per the guardrail in this engagement (no client-facing writes without
   explicit approval), every push needs a per-product "approve" UI before it
   goes live.

Phase 3 — orders & customers:

8. Pull `orders` into a new `cloudcart_orders` table for analytics + mail
   triage signals ("this customer has 3 open orders → escalate their email").
9. `customers` → `cloudcart_customers` for the B2B lead pipeline on `/export`.

Phase 4 — webhooks (replace polling):

10. `POST /webhooks` for `product.updated`, `order.created`, `order.updated`,
    `customer.created`. Webhook handler at `/api/cloudcart/webhook`.
11. Drop the periodic sync once webhooks are live; keep it as a nightly
    reconciliation safety net.

## What we will NOT do

- We will **not** call `DELETE /products/{id}` from the dashboard. If a product
  needs removal, it's a human decision in CloudCart's admin.
- We will **not** auto-PATCH descriptions without Frina's per-product approval.
  AI hallucination on a labeled bottle → wrong reality on the storefront. The
  guardrail explicitly forbids client-facing writes without manual review.
- We will **not** rely on the API as the only catalog source-of-truth until
  webhooks are configured — periodic full pulls are too slow for stock
  changes. Webhook-first design avoids this.

## Webhooks (real-time refresh — fixes the staleness)

Without webhooks the Supabase mirror is only as fresh as the last sync. With
webhooks CloudCart pings us within seconds of any change.

### What we register

| Event | Handler action |
|---|---|
| `product.created` | re-fetch the product, upsert |
| `product.updated` | re-fetch the product, upsert (handles price/desc/stock/etc.) |
| `product.deleted` | mark our row `availability = Discontinued` (preserves `ai_description`) |

Phase 3 will add `order.*` and `customer.*` to populate the mail / export pages.

### Auth scheme

CloudCart doesn't sign webhook payloads. The pattern is to set a custom
`request_headers` value when registering; CloudCart echoes it back on every
fire. The handler checks for `X-Webhook-Secret` matching env
`CLOUDCART_WEBHOOK_SECRET`. Reject with 401 if missing/wrong (still logged
in `cloudcart_webhook_events` for attack monitoring).

### Endpoint

- Handler: `POST /api/cloudcart/webhook`
- Health: `GET /api/cloudcart/webhook` → `{ok:true, note:...}`
- Bypasses the demo-cookie gate (see `src/lib/supabase/middleware.ts`
  `PUBLIC_ENDPOINTS`)

### Registering

The handler URL must be **publicly reachable** by CloudCart. For local dev use
a tunnel (cloudflared, ngrok). For production: any always-on Node host.

```bash
# 1. set CLOUDCART_WEBHOOK_SECRET in .env (any random string)
# 2. expose your handler URL publicly
# 3. dry-run first
node --env-file=.env scripts/register-cloudcart-webhooks.mjs \
     --url https://your-public-host/api/cloudcart/webhook --dry-run
# 4. for real
node --env-file=.env scripts/register-cloudcart-webhooks.mjs \
     --url https://your-public-host/api/cloudcart/webhook
```

To wipe all registered webhooks (e.g. switching dev URLs):

```bash
node --env-file=.env scripts/register-cloudcart-webhooks.mjs --delete-all
```

### Audit log

Every incoming webhook (good signature or not) lands in
`public.cloudcart_webhook_events`:

```sql
select event, cc_id, signature_ok, processed, process_error, received_at
from public.cloudcart_webhook_events
order by id desc
limit 20;
```

This is the table to check when "Frina changed a price 5 minutes ago and the
dashboard still shows the old one" — either we never got the event (CloudCart
didn't fire / our URL was down) or `process_error` will say why.

## Nightly safety-net resync (cron)

Even with webhooks live, a nightly full resync catches anything we missed
(webhook delivery failure, brief outage of our handler, a CloudCart bug). The
sync script is idempotent — running it on already-synced products is cheap
and safe.

### Option 1: GitHub Actions (recommended once deployed)

`.github/workflows/cloudcart-sync.yml`:

```yaml
name: CloudCart nightly resync
on:
  schedule:
    - cron: "0 2 * * *"  # 02:00 UTC = 05:00 Sofia
  workflow_dispatch:      # manual trigger from the Actions tab
jobs:
  resync:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "20"
      - name: Resync CloudCart
        env:
          CLOUDCART_API_BASE: ${{ secrets.CLOUDCART_API_BASE }}
          CLOUDCART_API_KEY:  ${{ secrets.CLOUDCART_API_KEY }}
          NEXT_PUBLIC_SUPABASE_URL:      ${{ secrets.NEXT_PUBLIC_SUPABASE_URL }}
          NEXT_PUBLIC_SUPABASE_ANON_KEY: ${{ secrets.NEXT_PUBLIC_SUPABASE_ANON_KEY }}
        run: node scripts/sync-cloudcart.mjs
```

Push the workflow, set the four secrets in GitHub repo settings, done.

### Option 2: Vercel Cron (if the dashboard lives on Vercel)

`vercel.json`:

```json
{
  "crons": [
    { "path": "/api/cloudcart/resync", "schedule": "0 2 * * *" }
  ]
}
```

`POST /api/cloudcart/resync` already exists and is the same impl as the CLI
script. Vercel cron uses the deployed env vars automatically.

### Option 3: Any Linux box with cron

```cron
0 2 * * * cd /path/to/repo && node --env-file=.env scripts/sync-cloudcart.mjs >> /var/log/dashboard-resync.log 2>&1
```

### Picking the schedule

The script does ~31 paginated reads at `page[size]=100` and ~31 RPC calls.
Real-world wall time: ~25 seconds. Run it once nightly during low-traffic
hours. Don't run it more than every few hours — it's a safety net, not the
primary mechanism.

## Rate limits

CloudCart returns these on **every** response:

```
X-Ratelimit-Limit:     100        # plan ceiling
X-Ratelimit-Remaining: 39         # tokens left in current window
X-Ratelimit-Reset:     1780143020 # unix seconds when window resets
X-Ratelimit-Info:      Your plan allows 100 requests per minute. You can
                       increase the rate limit upto 800 req/m at your admin
                       panel under Settings - API Keys page.
```

- **Default**: 100 req/min
- **Max**: 800 req/min (Frina can flip this in `https://drinkbring.com/admin/settings/api_keys`)
- **Page size**: 100 (HTTP 400 above that — `page.size must be between 1 and 100`)

### How we handle it (proactive, not reactive)

Implemented as a shared token bucket in `src/lib/cloudcart.ts`
(and mirrored in `scripts/sync-cloudcart.mjs`):

1. After each response, parse `X-Ratelimit-*` headers into module state.
2. Before each next request, `awaitSlot()`:
   - If `remaining <= 5` and window hasn't reset → sleep until reset.
   - Otherwise, pace at `60s / limit` (= 600ms by default) since the last response.
3. All callers chain through one `Promise` so 50 concurrent fetches naturally
   serialize at the safe rate.
4. As a defence-in-depth fallback, on a real 429 we honor `Retry-After`
   and retry up to 3 times.

This means we **never bounce off 429** under normal load. Even a full resync of
the catalog (31 paginated requests) finishes in ~25s comfortably within the
100/min budget.

### When you'd want the upgrade to 800/min

Phase 2 PATCH push: writing AI descriptions back to all 491 not-yet-pushed
products. At 100/min it takes ~5 minutes; at 800/min ~37 seconds. Frina can
upgrade temporarily for the big push, then revert.

`/settings` shows the current limit + the "може до 800" hint right next to the
CloudCart row.

## Probed 2026-09-22 (Frina's asks)

| Question | Answer | How it was measured |
|---|---|---|
| Can the API set a product's main photo? | **Yes, by ordering, not by a field.** The shop locks in the main photo when the product's first variant is created, or when a draft is published. Attach images BEFORE `POST /variants` and the storefront renders the photo; attach after (the old order) and it renders the shop logo. `image_id` itself is read-only (422). For an already-broken product, `PATCH draft:"yes"` then `draft:"no"` re-locks the photo. The storefront page cache (`x-cache: HIT`) can show the old page for a while afterwards. | 3 throwaway hidden products 2026-09-22: photo→variant = photo; variant→photo = logo; draft→variant→photo→publish = photo. 40 newest products: the 4 never saved in admin all had variant→photo. |
| Do product tags exist in the API? | **No.** Not in `products-update` docs; `fields[products]=tags` → nothing; `filter[tag]`/`include=tag` → 400; `/product-tags` → 404. Only customer, blog and subscriber tags exist. | API probes + developers.cloudcart.com index. |
| What does the storefront search read? | Name, **short_description and the long description**. The real parameter is `?query=` (`?q=` serves a cached listing). | Search typed in the site's own box: „нарежда“ (a word only in product 8617's description) → exactly that product; „Сингълтън“ (only in a short_description) → the two Singleton whiskies. |
| Can a published blog article be edited? | **Yes.** `PATCH /posts/{id}` with `content`, `name`, `seo_title`, `seo_description` (developers.cloudcart.com/2.0/blog-posts-update). `url_handle` is never sent. | Used by `updateBlogPost` / `syncPublishedPost`. |
| Is there a cigars category? | **No** (GET /categories/477 → 404, nothing named „пур…“). Create it in admin, then set `CLOUDCART_CIGAR_CATEGORY_ID`. | API probe. |

## Probed 2026-09-26 (stock)

| Question | Answer | How it was measured |
|---|---|---|
| Why does the admin list a product's quantity as ∞? | The product has `tracking:"no"`. The variant's `quantity` is stored and returned by the API regardless; ∞ is the display for "not tracked", not a missing number. `PATCH /products/{id}` `tracking:"yes"` makes the count appear at once. | The 6 products in the team's screenshot all had `tracking:"no"` and stored counts of 1–2; after the PATCH the API reads `"yes"`. |
| What is the shop's norm, tracked or not? | **Tracked.** 2,937 of 2,947 products have `tracking:"yes"`; the 10 with `"no"` were all created by this dashboard since July 2026 (the create path's old default). | Every products page (30 × 100, `sort=id`, `fields[products]=tracking`), 2026-09-26. |
| Can a variant's stock be written? | **Yes**: `PATCH /variants/{id}` with `attributes.quantity` → 200 (`patchVariantQuantity`). The update-in-place path did not send it until 2026-09-26. | No-op PATCH of variant 8933 (Au Vodka) with its current 0. |
