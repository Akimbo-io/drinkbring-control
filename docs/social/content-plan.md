> Note (Oct 2026): the Mon/Thu cadence below is outdated. The current calendar is `buildCalendar()` in `src/lib/social-calendar.ts` (print a month with `npx tsx scripts/_social-plan-print.mts 2026-11`).

# Monthly content plan (/social/plan)

Contract Приложение 1, A.3.1: a monthly plan of recommended posts per channel
with text, visual, recommended time and audience.

- Cadence: Monday photo (Facebook + Instagram), Thursday video / Reel
  (Instagram + TikTok + Facebook), 19:00 Sofia. `monthSlots()` in
  `src/lib/social-plan.ts`.
- Inputs to the one Claude call: up to 220 in-stock products with price,
  promo price and stock; the products where we are at or under the market
  average (`getCompetitorPriceData`); the Bulgarian retail calendar for the
  month (`seasonalEvents()`: name days, Black Friday, Никулден, Christmas,
  Easter and so on).
- Output per slot: product (validated against the catalog by id or exact
  name), theme, ready caption ending with „Консумирай отговорно", visual
  brief, audience, reason. Stored in `content_plans` / `content_plan_slots`
  (db/055).
- "Направи чернова" (`POST /api/social/plan/draft`) creates one
  `social_posts` draft per channel with the caption, the product link and
  the slot time, and marks the slot drafted. The drafts then take the normal
  path: image in the composer, approval, hand-off to Buffer. The plan never
  publishes anything by itself.
- Regenerating a month replaces planned slots and keeps drafted ones.
- Cost: `social.plan` in `src/lib/credits/pricing.ts` (estimate, measure
  after the first live runs). Runs as a background job so it survives
  navigating away.

Tests: `npx tsx --test scripts/_social-plan.test.mts`.
