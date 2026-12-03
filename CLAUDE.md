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
   number is one above the highest file in `db/` (as of Dec 2026 that is `062_...`; note `036` is used twice).
   You cannot apply it: tell the user clearly, in Bulgarian, that **someone must paste the file into the
   Supabase SQL editor and run it by hand**, and do it **before** merging code that needs it.
   Write migrations idempotent (`if not exists`, `on conflict do nothing`, `drop policy if exists`), like the existing ones.
   Changing table structure, RLS policies or auth = needs a developer to review.
3. **Never write to CloudCart (the live shop) in tests, scripts or experiments.** The live-write functions
   are in `src/lib/cloudcart.ts`: `patchVariantPrice`, `patchVariantQuantity`, `patchProductDescription`, `patchProductTags`,
   `setProductVendor`, `linkRelatedProducts`, `createProduct`, `createVariant`, `attachProductImages`,
   `createBlogPost`, `updateBlogPost`. Do not call them outside the existing approved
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
   (gitignored) and in Vercel; keys of outside services can also be typed by an owner in `Настройки → Връзки` (stored encrypted). A new setting = an empty line in `.env.example` plus a note to the user
   that the hosting admin must add the value in Vercel.
7. **The live/test switch is the owner's.** `Настройки → Режим на таблото` (`app_settings.live_mode`,
   read by `isLiveMode()` in `src/lib/app-settings.ts`) decides whether approved actions really write
   to the shop, Buffer and the blog. The shop and Buffer connections check it themselves before every write. Never flip it from code or SQL. `LIVE_MODE_LOCKED=true` forces test mode.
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
| Video studio (9:16 product videos; making new ones is off) | `/studio` | `src/lib/studio-switch.ts` (the off switch), `src/lib/studio.ts`, `tools/content-studio/` (Python + ffmpeg, local only, cannot run on Vercel) |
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
- `.claude/rules/`: the traps of each area. Claude Code loads a file only when you work on that area's code.
- `src/lib/`: all business logic (see the module table).
- `db/`: numbered SQL migrations, applied **by hand** in Supabase. What the database looks like **today**:
  `docs/db-schema.md` (generated, read this instead of the migrations; refresh with `pnpm db:schema`).
- `scripts/`: one-off tools and tests. `scripts/_*.test.mts` / `scripts/_*.test.mjs` are the tests.
- `docs/`: deeper documentation (see section 11). `public/brand/drinkbring-logo.png`: the badge stamped on images.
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
`.env.example` lists every setting the code reads (a check enforces it).

## 7. Check every change

```bash
pnpm check         # types, lint, all tests and the repo rules, under a minute. Run it after every change.
pnpm check:full    # the same plus the production build. GitHub runs this on every pull request.
npx tsx --test scripts/_social-plan.test.mts   # one test file
```

All of it passes on `main`, so anything that fails is yours. Needs no keys. `scripts/_repo-rules.test.mjs` holds the
rules a type check cannot see (logins, front gate, live/test switch, named files exist, settings listed).
A broken scratch `.mts` anywhere fails the type check. For UI changes also open the page in `pnpm dev`, desktop and phone width.

## 8. Release flow (summary; full steps in `.claude/skills/safe-release/SKILL.md`)

branch → change → `pnpm check:full` → commit → push branch (Vercel makes a preview link) →
explain in Bulgarian what changed, what was checked, what the user should look at, and any SQL to run →
open a pull request → the person presses "Merge" on GitHub → confirm the production deployment finished. To undo: `git revert` the
merge on a new branch and release that the same way. Always `git fetch` first; only fast-forward `main`.

## 9. Scheduled jobs

Supabase pg_cron jobs POST to `/api/cron/*` with the `X-Cron-Secret` header. Details: `.claude/rules/jobs.md`.
Changing *when* a job runs = SQL in Supabase (`cron.alter_job`), not a code change.

## 10. Gotchas that cut across areas

- **CloudCart HTTP 402 "failed payments"**: when a CloudCart billing item for the shop is unpaid, the API
  answers 402 and *every* agent that reads or writes the shop stops (sync, competitors, blog, catalog).
  No code fix: the shop owner pays it in the CloudCart admin. Do not confuse with the app's own 402
  "Няма достатъчно средства", which is the internal credits balance (`/credits`, `src/lib/credits/index.ts`).
- **Live mode replaced the old env flags**: writes are gated by `isLiveMode()`. `CLOUDCART_PUSH_ENABLED`,
  `BLOG_PUBLISH_ENABLED` and `SOCIAL_PUBLISH_ENABLED` in old comments do nothing.
- **Outside services**: one file each, keys only through `serviceKey()` (`src/lib/service-keys.ts`). See `.claude/rules/services.md`.
- **Claude API**: reuse `callClaude` from `src/lib/anthropic.ts`. Never send `temperature`, `top_p`,
  `budget_tokens` or assistant prefill (current models answer 400). Do not hardcode new model IDs in many places.
- **Long-running scripts** get killed; use resumable chunks (see `docs/catalog-product-pipeline.md`).
- **Bots only process recent products** (client rule, 28 Oct 2026): `isRecentProduct()` in `src/lib/product-window.ts`
  = changed in CloudCart within N months (default 24, owner sets 12-36 in `Настройки → Ботове`, stored in
  `app_settings.product_window`, read by `getProductWindowMonths()`) OR stock > 0; unknown date = recent. Used by the
  competitor match + `/competitors`, AI description gap-fill, blog shortlist, social plan, tag backfill. The catalog
  sync stays FULL, and catalog dedup still matches ALL products (old matches are only labelled). Reuse it for any new
  bot that loops over products.
- **Underscore scripts** (`scripts/_*` that are not `.test.`) are past one-off jobs and some write to the live
  database or shop: never run one without reading it and an explicit human "да".

## 11. Docs and skills

- `docs/PRODALZHI-OT-TUK.md`: what is left to do and how ownership moves (Dec 2026). Start there when asked "what is next".
- `docs/START-TUK.md`: team guide in Bulgarian. `PRODUCT.md`: users, purpose, design principles.
- `docs/catalog-product-pipeline.md`: the product method. `docs/cloudcart.md`: shop API, webhooks, rate limits.
- `docs/requests.md`: change requests („Заявки“). `docs/social/publishing-go-live.md`: Buffer setup.
- `docs/blog/BLOG-STANDARD.md`: editorial standard. `db/README.md`: moving or recreating the database.

Project skills in `.claude/skills/`: `safe-release` (every change), `add-competitor-shop`, `change-content-calendar`,
`change-blog-style`, `change-product-copy-style`, `change-product-image-style`, `add-digest-topic`.
