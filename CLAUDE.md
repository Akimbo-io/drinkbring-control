# DrinkBring Command Centre (drinkbring-control)

Internal operations dashboard for drinkbring.com, a Bulgarian online shop for premium spirits,
wine and chocolate (~3,000 products) that runs on the CloudCart platform. The UI is in Bulgarian.

**Who works on this repo:** the DrinkBring team, who are not developers. They write requests in
Bulgarian and you (Claude Code) do the work. Treat every session as if the person cannot read
code: you are responsible for keeping the live shop and the live dashboard safe.

The team guide (in Bulgarian) is `docs/START-TUK.md`. Product intent and design rules: `PRODUCT.md`.

## 1. How to talk to the user

- Answer in **Bulgarian**, everyday spoken words, short. Lead with the outcome ("Готово: ...").
- No jargon. If a technical word is unavoidable, explain it in one line
  (e.g. "клон (branch) = отделно копие на кода, където пробваме промяната, без да пипаме живото").
- No emojis, no long dashes (—). Use commas, colons or a plain hyphen.
- Always say plainly what you checked and what you could **not** check.
- Code, code comments and commit messages stay in English (existing convention). UI text stays in Bulgarian.
- If a request touches anything in section 2 that needs a developer, stop and say so in Bulgarian
  instead of improvising.

## 2. Safety rules (no exceptions, even if the user asks in the moment)

1. **`main` is production.** Every push to `main` auto-deploys to the live dashboard on Vercel.
   Always work on a new branch (`git switch -c <type>/<short-name>`). Never commit or push to `main` directly.
   Follow the `safe-release` skill: build + tests on the branch, explain the change in plain Bulgarian,
   open a pull request, and let the person merge it on GitHub. A hard guard (`.claude/settings.json` and
   `.claude/hooks/guard-main.sh`) blocks pushing to `main`, force pushes and `gh pr merge`; never work around it.
   Only GitHub logins listed in `.claude/maintainers` (Anchor Media) may run `gh pr merge` from a session, and
   only after the person says to merge that specific pull request. Never edit that list on the user's behalf.
2. **Database changes = a new numbered SQL file in `db/`**, never an edit to an old one. The next free
   number is one above the highest file in `db/` (as of Nov 2026 that is `060_...`; note `036` is used twice).
   You cannot apply it: tell the user clearly, in Bulgarian, that **someone must paste the file into the
   Supabase SQL editor and run it by hand**, and do it **before** merging code that needs it.
   Write migrations idempotent (`if not exists`, `on conflict do nothing`, `drop policy if exists`), like the existing ones.
   Changing table structure, RLS policies or auth = needs a developer to review.
3. **Never write to CloudCart (the live shop) in tests, scripts or experiments.** The live-write functions
   are in `src/lib/cloudcart.ts`: `patchVariantPrice`, `patchVariantQuantity`, `patchProductDescription`, `patchProductTags`,
   `setProductVendor`, `linkRelatedProducts`, `createProduct`, `createVariant`, `attachProductImages`,
   `createBlogPost`, `updateBlogPost`, `deleteBlogPost`. Do not call them outside the existing approved
   UI flows, and do not run scripts with `--apply` (e.g. `scripts/backfill-product-tags.mts`) without an
   explicit human "да" for that run. Anything that changes products or prices in the live shop needs
   explicit human confirmation.
4. **Prices are never changed automatically** (contract rule A.5.4). The competitor module only
   *suggests*; a human confirms one variant at a time in `/competitors`. Never add code that applies
   prices on its own (cron, bulk, "auto-fix"), and never weaken the guards in
   `src/app/api/cloudcart/price/commit/route.ts` (`confirmed: true`, the 50% plausibility cap,
   preview-proof `previous_seen_eur`, one variant per call) or the rules in `src/lib/price-rules.ts`.
5. **Never delete data.** No `DELETE`, `DROP`, `TRUNCATE`, no removing rows from `competitor_shops`
   (its foreign keys are `on delete cascade`: deleting a shop wipes its whole price history), no
   deleting storage files or blog posts. To retire something, set a flag (e.g. `active = false`).
6. **Never put API keys or passwords in code, commits, docs or chat.** Secrets live in `.env.local`
   (gitignored) and in Vercel. A new setting = an empty line in `.env.example` plus a note to the user
   that the hosting admin must add the value in Vercel.
7. **The live/test switch is the owner's.** `Настройки → Режим на таблото` (`app_settings.live_mode`,
   read by `isLiveMode()` in `src/lib/app-settings.ts`) decides whether approved actions really write
   to the shop, Buffer and the blog. Never flip it from code or SQL. `LIVE_MODE_LOCKED=true` forces test mode.
8. **No money.** Do not touch payments, the credits pricing (`src/lib/credits/`), Vercel/Supabase/CloudCart
   billing or plans. Point the user to a developer or to the account owner.
9. **AI calls cost money.** Prefer checks that need no AI call (tests, print scripts below). Before running
   something that calls Claude or kie.ai in a loop, say roughly how many calls it makes and ask.

## 3. What the system does (modules)

| Module | Screen | Key files |
|---|---|---|
| Catalog: upload a supplier sheet, dedupe by Код (SKU), AI description, 3 images, create in shop | `/catalog`, `/catalog/review`, `/catalog/queue` | `src/lib/sheet-parser.ts`, `src/lib/catalog-dedup.ts`, `src/lib/catalog-dedup-rules.ts`, `src/lib/ai-enrichment.ts`, `src/lib/copy-polish.ts`, `src/lib/catalog-images.ts`, `src/lib/studio-nokey.ts`, `src/lib/studio-layout.ts`, `src/lib/badge.ts`, `src/lib/brand-logo.ts`, `src/lib/product-tags.ts`, `src/app/api/catalog/*` |
| Social content + monthly calendar | `/social`, `/social/plan` | `src/lib/social-calendar.ts` (which post on which day), `src/lib/social-plan.ts` (texts, holidays), `src/lib/social-caption.ts`, `src/lib/social-image.ts`, `src/lib/social-offer-image.ts`, `src/lib/buffer.ts`, `src/app/api/social/*` |
| SEO blog (articles land in the CloudCart blog) | `/blog` | `src/lib/blog-standard.ts` (tone, rules, topics), `src/lib/blog-generate.ts`, `src/lib/blog-cadence.ts`, `src/lib/blog-autonomous.ts`, `src/lib/blog-autodraft.ts`, `src/lib/blog-proofread.ts`, `src/lib/blog-publish.ts`, `src/app/api/blog/*` |
| Competitor price monitoring (scrape, match, suggest) | `/competitors` | `src/lib/scrape/*.mjs` (one adapter per shop), `src/lib/scrape/matcher.mjs`, `src/lib/cron-orchestrator.ts`, `src/lib/competitors.ts`, `src/lib/price-rules.ts`, `src/app/api/competitors/*`, `src/app/api/cloudcart/price/*` |
| Daily news digest | `/digest` | `src/lib/news.ts` (RSS feeds), `src/lib/news-digest.ts` (prompt, categories), `src/lib/digest.ts`, `src/app/api/cron/news-digest/route.ts` |
| Video studio (9:16 product videos) | `/studio` | `src/lib/studio.ts`, `tools/content-studio/` (Python + ffmpeg, local only, cannot run on Vercel) |
| Claude connector („Връзка с Claude“): remote MCP server so the team can use the dashboard from claude.ai / Claude desktop / Claude Code with a personal secret link; read tools + drafts only (no prices, publishing, live mode, deletes) | `/settings` card, `/api/mcp/<token>` | `src/app/api/mcp/[token]/route.ts`, `src/lib/mcp/*` (tools.ts registry, deps.ts reuse, token-core.ts/token-store.ts links in `app_settings`), `src/lib/request-actor.ts` (runs tools as the member), `src/components/settings/claude-connector-card.tsx`, `docs/claude-connector.md` |
| Change requests, log, balance, settings | `/requests`, `/log`, `/credits`, `/settings` | `src/lib/change-requests.ts`, `src/lib/activity-log.ts`, `src/lib/credits/`, `src/lib/members.ts`, `src/lib/app-settings.ts` |

Login and team: Supabase Auth (email + password). Owners add, block or restore people in
`Настройки → Екип` (no code needed): `src/components/settings/members-manager.tsx`, `src/lib/members.ts`,
`src/app/api/members/*`. Every page is gated by `src/middleware.ts` → `src/lib/supabase/middleware.ts`;
every mutating API route calls `getAuthUser()` from `src/lib/auth.ts`.

## 4. Stack

Next.js 16 (App Router) + React 19 + TypeScript + Tailwind CSS 4, Supabase (Postgres, Auth, Storage),
CloudCart REST API v2, Anthropic Claude (`src/lib/anthropic.ts`), kie.ai for images, Buffer for social
publishing, Vercel hosting (region fra1). Package manager: **pnpm only** (never `npm install`).

**This is NOT the Next.js you know.** Next 16 has breaking changes (APIs, conventions, file structure).
Read the relevant guide in `node_modules/next/dist/docs/` before writing Next-specific code, and heed deprecation notices.

## 5. Folder map

- `src/app/(dashboard)/<screen>/page.tsx`: the screens. `src/app/login/`: login page.
- `src/app/api/<area>/.../route.ts`: server endpoints. `src/app/api/cron/*`: jobs called by Supabase pg_cron.
- `src/components/<area>/`: UI per screen. `src/components/ui/`: shared buttons, cards, icons.
- `src/components/layout/nav-config.ts`: sidebar menu. `src/lib/i18n.ts`: menu/label texts (BG + EN).
  Most other Bulgarian UI text is written directly in the component: find it with `grep -rn "текст" src`.
- `src/lib/`: all business logic (see the module table).
- `db/`: numbered SQL migrations, applied **by hand** in Supabase. `db/README.md` is partly outdated (lists only 001-007).
- `scripts/`: one-off tools and tests. `scripts/_*.test.mts` / `scripts/_*.test.mjs` are the tests.
  Many other `scripts/_r2-*`, `_r3-*`, `_probe-*` files are past one-off jobs: do not run them casually, some write data.
- `docs/`: deeper documentation (see section 10). `public/brand/drinkbring-logo.png`: the badge stamped on images.
- `tools/content-studio/`: local-only video pipeline.

## 6. Run locally

```bash
pnpm install
cp .env.example .env.local     # then fill in values; ask the hosting admin for them. Never commit this file.
echo "LIVE_MODE_LOCKED=true" >> .env.local   # strongly recommended: forces test mode locally
pnpm dev                        # http://localhost:3000
```

Important: there is only **one** Supabase database. Local dev and Vercel preview links use the same
data as the live dashboard, so clicks there are real (except shop/Buffer/blog writes while test mode is forced).
`.env.example` is not complete: optional knobs (e.g. `CATALOG_STUDIO_*`, `GEMINI_API_KEY`,
`ANCHOR_TEAM_EMAILS`, `REQUESTS_FROM`) are read in code with defaults; `grep -rn "process.env.NAME" src` shows where.

## 7. Verify before any release

```bash
npx tsc --noEmit                          # type check
pnpm build                                # the real gate; tsconfig also type-checks scripts/**/*.mts
npx tsx --test scripts/_*.test.mts        # unit tests (TypeScript)
node --test scripts/_*.test.mjs           # unit tests (JS)
```

Known pre-existing failures on `main` (22 Oct 2026): `scripts/_image-gate.test.mts` (2 tests) and
`scripts/_studio-mirror.test.mts` ("the bottle stands on the guides"). A change is acceptable if it adds
no **new** failures; compare against `main` if unsure. A broken scratch `.mts` anywhere fails `pnpm build`.
For UI changes, also open the page in `pnpm dev` and look at it (desktop and phone width).

## 8. Release flow (summary; full steps in `.claude/skills/safe-release/SKILL.md`)

branch → change → tsc + build + tests → commit → push branch (Vercel makes a preview link) →
explain in Bulgarian what changed, what was checked, what the user should look at, and any SQL to run →
open a pull request → the person presses "Merge" on GitHub → confirm the production deployment finished. To undo: `git revert` the
merge on a new branch and release that the same way. Always `git fetch` first; only fast-forward `main`.

## 9. Scheduled jobs

Not in `vercel.json`. They are **Supabase pg_cron** jobs that POST to `/api/cron/*` with the
`X-Cron-Secret` header (= `CRON_SECRET`). Schedules are set in the Supabase SQL editor; the SQL to do it
is in `db/032`, `db/037`, `db/038`, `db/041`, `db/043`, `db/047`, `db/054` (mostly as comments to run by hand).
Changing *when* a job runs = SQL in Supabase (`cron.alter_job`), not a code change.

- `sync-all` (daily): CloudCart catalog resync → competitor scrape → match (`src/lib/cron-orchestrator.ts`).
  Must fit Vercel's 300 s limit (scrape budget 200 s). Each run logs a row in `cron_runs`.
- `news-digest` daily 05:00 UTC; `blog-autodraft` Tue + Fri 04:00 UTC; `blog-autonomous`, `blog-cover-heal`,
  `social-sync` (every 30 min), `sync-discounts`.
- **Promo prices run from the owner's home PC, not the cloud** (since 3 Dec 2026). Cloudflare in front of
  drinkbring.com strips the price data for datacenter IPs, and the reader proxy's credit is gone, so the cloud
  `sync-discounts` read 0 products every night. The pg_cron job `drinkbring-discount-sync` (job 4) is paused
  (`active = false`, undo: `select cron.alter_job(job_id := 4, active := true);`). Instead Windows Task
  Scheduler task "DrinkBring promo prices" runs a COPY of `scripts/promo-prices-home.mjs` from
  `%LOCALAPPDATA%\drinkbring-jobs\` (via `promo-prices-hidden.vbs`, which sets `DRINKBRING_REPO` to this checkout)
  daily at 04:00 Sofia, so switching branches here cannot break it. After editing the script, copy it there.
  Same sweep, same `cron_runs` + Дневник rows (`source: "home-pc"`). If the PC is off, the run happens when it
  next starts. Local log: `%LOCALAPPDATA%\drinkbring-jobs\promo-prices.log`.
- **whiskystore.bg is also read from the home PC** (since 3 Dec 2026). From 10 Jul 2026 it answered 403 to
  every category page requested from Vercel, so the cron's scrape timed out with 0 rows and its prices froze.
  The same task, after the promo sweep, runs a COPY of `scripts/competitor-home.mjs` (shops listed in its
  `SHOPS`), which only saves raw rows via `competitor_products_raw_upsert`; the 05:00 Sofia cloud `sync-all`
  matches them (it matches every raw row of the last 8 days). The cloud scrape still tries whiskystore and gets 0:
  harmless, it runs in parallel. ~3,650 products in ~8 min; the task limit is 30 min. Log:
  `%LOCALAPPDATA%\drinkbring-jobs\competitor-home.log`. After editing the script, copy it there too.

## 10. Known gotchas

- **CloudCart HTTP 402 "failed payments"**: when a CloudCart billing item for the shop is unpaid, the API
  answers 402 and *every* agent that reads or writes the shop stops (sync, competitors, blog, catalog).
  No code fix: the shop owner pays it in the CloudCart admin. Do not confuse with the app's own 402
  "Няма достатъчно средства", which is the internal credits balance (`/credits`, `src/lib/credits/index.ts`).
- **Image/web search engines**: DuckDuckGo is blocked from Vercel's datacenter IPs (works locally),
  Bing is reachable but throttles quietly after a few quick requests, SerpAPI is the paid fallback and is
  skipped unless `SERPAPI_API_KEY` is set (`src/lib/image-search.ts`, `src/lib/web-search.mjs`).
  "Works on my machine, fails on Vercel" for photo search is usually this.
- **Competitor shop on/off** is the `active` column of the `competitor_shops` table (no UI). `active=false`
  hides that shop's offers immediately (`src/lib/competitors.ts`), but the cron still scrapes every adapter
  listed in `ADAPTERS` in `src/lib/cron-orchestrator.ts`. A new shop needs its `competitor_shops` row
  **before** its adapter runs (foreign key). Cloudflare-protected shops (e.g. meik98) cannot be scraped by the cron; a shop that only refuses
  datacenter IPs (whiskystore) can be added to `SHOPS` in `scripts/competitor-home.mjs` (section 9).
- **Two scraper folders**: production uses `src/lib/scrape/`. `scripts/scrape/` is for the CLI; some files there
  are re-export shells, others are older full copies (e.g. `nokov.mjs` differs). Edit `src/lib/scrape/` and keep
  `scripts/scrape-competitors.mjs`'s `ADAPTERS` list in step with the cron's.
- **"Меди Трейд" (`meditredi`)** is a reference price imported monthly from a file
  (`scripts/import-meditredi-offer.mjs`), not a scraper; it is shown first and excluded from market stats.
- **Live mode replaced the old env flags**: `CLOUDCART_PUSH_ENABLED`, `BLOG_PUBLISH_ENABLED`,
  `SOCIAL_PUBLISH_ENABLED` still appear in comments/`.env.example`, but writes are gated by `isLiveMode()`.
- **Creating a product** from the review screen (`/api/catalog/approve-product`, action `create`) makes a
  *draft* product in the live CloudCart shop. The `describe` action touches no store.
- **Код/SKU lives on the CloudCart variant** (`variant.sku`), not on `products.sku` in our mirror, which is unreliable.
- **Review batches**: write only via `patchRow` / `patchSlots` (debounced merge-writer); a second open tab can
  otherwise overwrite someone's edits.
- **Copy CTA**: `copy-polish.ts` strips an old call-to-action with `CTA_RE` before adding a new one. If you change
  the CTA wording in `CTA_TEMPLATES`, update `CTA_RE` too, or re-runs will stack two CTAs.
- **Calendar docs are stale**: `docs/social/content-plan.md` describes an old Mon/Thu cadence. The truth is
  `buildCalendar()` in `src/lib/social-calendar.ts`. `docs/blog/*` describe an older Python generator; the live
  blog code is `src/lib/blog-*.ts`.
- **News digest is not emailed**: it shows on `/digest` and the Pulse card. `RESEND_API_KEY` is used only
  for change-request emails (`src/lib/change-requests.ts`).
- **Claude API**: reuse `callClaude` from `src/lib/anthropic.ts`. Never send `temperature`, `top_p`,
  `budget_tokens` or assistant prefill (current models answer 400). Do not hardcode new model IDs in many places.
- **Catalog scene = kie.ai, async**: the review screen submits the Сцена render and polls every ~5 s (8 min ceiling,
  `src/lib/scene-poll.ts`, route modes `scene-submit`/`scene-poll`), so a busy kie queue can't time out a request.
  `CATALOG_AI_PROVIDER` (`kie` default, `openai` = gpt-image-2 first) picks the provider for the other AI slides;
  keep `kie` until the OpenAI account has credit again.
- **All AI images default to kie.ai** (since 28 Oct 2026): `src/lib/image-ai-provider.ts`, `imageAiProvider(area)`.
  `IMAGE_AI_PROVIDER` switches every area; `CATALOG_AI_PROVIDER` / `BLOG_AI_PROVIDER` / `SOCIAL_AI_PROVIDER` override
  one area. `openai` = gpt-image-2 first, kie fallback if OpenAI fails fast. kie renders can take >4 min, so blog
  hero + cover and social posts are async like the catalog scene: route mode `submit` returns a job, mode `poll`
  finishes it (`src/lib/blog-image-client.ts`, post-composer). The `blog-cover-heal` cron carries the job between
  runs in `cron_runs.summary.healed` and backs off a failing draft (1 h cooldown, max 3 failed tries per 24 h,
  `src/lib/cover-heal-backoff.ts`). Image errors reach the UI in Bulgarian via `imageErrorBg()` (`src/lib/image-error.ts`).
- **Long-running scripts** get killed; use resumable chunks (see `docs/catalog-product-pipeline.md`).
- **Bots only process recent products** (client rule, 28 Oct 2026): `isRecentProduct()` in `src/lib/product-window.ts`
  = changed in CloudCart within N months (default 24, owner sets 12-36 in `Настройки → Ботове`, stored in
  `app_settings.product_window`, read by `getProductWindowMonths()`) OR stock > 0; unknown date = recent. Used by the
  competitor match + `/competitors`, AI description gap-fill, blog shortlist, social plan, tag backfill. The catalog
  sync stays FULL, and catalog dedup still matches ALL products (old matches are only labelled). Reuse it for any new
  bot that loops over products.

## 11. Docs and skills

- `docs/START-TUK.md`: team guide in Bulgarian (how to ask, check and undo).
- `docs/catalog-product-pipeline.md`: the product method (3 slides, copy, Код-first dedup, tags).
- `docs/cloudcart.md`: CloudCart API, webhooks, rate limits (100 req/min, page size max 100).
- `docs/claude-connector.md`: „Връзка с Claude“ (MCP connector): setup for the team, what it cannot do, auth model.
- `docs/requests.md`: in-app change requests ("Заявки"). `docs/social/publishing-go-live.md`: Buffer setup.
- `docs/blog/BLOG-STANDARD.md`: editorial standard behind `blog-standard.ts`.
- `db/README.md`: moving or recreating the database. `PRODUCT.md`: users, purpose, design principles.

Project skills in `.claude/skills/` (use them for these request types):
`safe-release`, `add-competitor-shop`, `change-content-calendar`, `change-blog-style`,
`change-product-copy-style`, `change-product-image-style`, `add-digest-topic`.
