---
paths:
  - "src/app/api/cron/**"
  - "src/lib/cron-orchestrator.ts"
  - "src/lib/supabase/middleware.ts"
  - "scripts/*-home.mjs"
  - "db/*cron*"
---

# Scheduled jobs

pg_cron jobs on 3 Dec 2026 (UTC): `discount-sync` 02:00, `daily-sync` 03:00, `blog-autodraft` Tue + Fri 04:00,
`news-digest` 05:00, `blog-autonomous` 06:00, `blog-cover-heal` every 15 min. `social-sync` has no pg_cron job yet:
create it (`db/054`) once Buffer has connected channels. The SQL for each is in `db/032`, `037`, `038`, `041`, `043`, `047`, `054`.

- **A new `/api/cron/*` endpoint must be added to `PUBLIC_ENDPOINTS`** in `src/lib/supabase/middleware.ts`, or the
  scheduler is redirected to /login (a check enforces this).
- **The jobs' password** (`X-Cron-Secret`) must be the same in Vercel (`CRON_SECRET`) and in the `_*_fire` database
  functions, or every job is refused with 401. Change it only with `node scripts/rotate-cron-secret.mjs --yes`, run by a
  person (without `--yes` it only looks). It does both sides, prints no value, and is safe to run again. Do it when someone
  leaves or the project moves. The value inside the old `db/` files is dead; never write a real one in a new file.
- **`sync-all`**: catalog resync → competitor scrape → match (`src/lib/cron-orchestrator.ts`). Must fit Vercel's 300 s
  limit and already uses about 254 s. Each run logs a row in `cron_runs`.
- **Promo prices come from the shop's own promo list** (`GET /product-to-discount`, `src/lib/promo-prices.ts`, since
  Dec 2026): `sync-discounts` needs no PC, reader proxy or storefront page. It saves every live promo into
  `products.discount_price` and clears the ended ones. If a campaign is running that the list does not price (for
  example a percentage on a whole category) the run is marked failed with the campaign's name and nothing is cleared.
  Before that it swept drinkbring.com, which Cloudflare hides from datacenter IPs, so for a while it ran on a home PC
  (`scripts/promo-prices-home.mjs`, `src/lib/scrape/drinkbring-discounts.mjs`: both can go once the cloud job has run
  for a week). The pg_cron job is `drinkbring-discount-sync` (job 4): paused and switched on again on 3 Dec 2026, first
  cloud night 4 Dec. The home PC no longer reads promo prices.
- **whiskystore.bg is also read from the home PC** (since 3 Dec 2026). From 10 Jul 2026 it answered 403 to
  every category page requested from Vercel, so the cron's scrape timed out with 0 rows and its prices froze.
  A Windows task there (04:00 Sofia) runs a COPY of `scripts/competitor-home.mjs` (shops listed in its
  `SHOPS`), which only saves raw rows via `competitor_products_raw_upsert`; the 05:00 Sofia cloud `sync-all`
  matches them (it matches every raw row of the last 8 days). The cloud scrape still tries whiskystore and gets 0:
  harmless, it runs in parallel. ~3,650 products in ~8 min; the task limit is 30 min. Log:
  `%LOCALAPPDATA%\drinkbring-jobs\competitor-home.log`. After editing the script, copy it there too.
