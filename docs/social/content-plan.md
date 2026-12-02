> Note (Oct 2026): the Mon/Thu cadence below is outdated. The current calendar is `buildCalendar()` in `src/lib/social-calendar.ts` (print a month with `npx tsx scripts/_social-plan-print.mts 2026-11`).

# Monthly content plan (/social/plan)

Contract Приложение 1, A.3.1: a monthly plan of recommended posts per channel
with text, visual, recommended time and audience. Since 2026-09 the month
follows Frina's template (her WhatsApp message of 2026-09-11 and the answers
that followed). The template is pure code in `src/lib/social-plan-template.ts`;
the model call and the I/O are in `src/lib/social-plan.ts`.

## The month (weeks start at the first Monday; times are Sofia)

| Week | What | Who writes it |
|---|---|---|
| 1 | The 7 newest in-stock products (highest CloudCart ids), one a day Mon–Sun 19:00; one drinks-news post Thu 12:00 (distillery, winery, new product, cocktail) picked from the latest `news_digests` headlines | model |
| 2 | Gift ideas for the sign active that week: Mon woman, Tue man, Wed woman, Thu man, Fri woman, Sat man at 19:00; Sunday repeats Monday (12:00) and Tuesday (19:00) | model; reposts by code |
| 3 | Two-bottle deals Mon wine, Wed vodka, Fri whisky (12:00); cocktail Fri 19:00; product story video Sat 19:00 | deals by the operator (placeholders), rest by model |
| 4+ | empty until Frina says what goes there | — |

- Zodiac: `zodiacForMonth()` = the sign on week-2 Monday (October → Libra, her
  example). Flavour notes per sign: `app_settings.zodiac_notes` (Aleksandra's
  list, edited from the plan page) over the built-in `ZODIAC_DEFAULT_NOTES`.
- Two-bottle deals: bottles, price and valid days come from Aleksandra and Adam
  each month, and they create the promotion in the shop. The slot lands with no
  caption; „Редактирай" on the card (PATCH `/api/social/plan/slot/[id]`) fills
  product and text, then „Направи чернова" as usual.
- A slot's template is recovered from its time (`slotTemplate(slot_at)`), so no
  column was added: the plan is always generated from `monthSlots()`.
- Nov/Dec Black Friday and Christmas offers come from their e-mail campaign and
  are added by hand.

## Mechanics (unchanged)

- Inputs to the one Claude call: up to 220 in-stock products (the 7 newest
  first) with price, promo price and stock; the products where we are at or
  under the market average (`getCompetitorPriceData`); the Bulgarian retail
  calendar for the month (`seasonalEvents()`); the zodiac notes; the latest
  news headlines.
- Output per slot: product (validated against the catalog by id or exact
  name; a "new product" slot keeps the product the code assigned), theme,
  ready caption ending with „Консумирай отговорно", visual brief, audience,
  reason. Stored in `content_plans` / `content_plan_slots` (db/055 — must be
  applied in Supabase for the page to work).
- "Направи чернова" (`POST /api/social/plan/draft`) creates one
  `social_posts` draft per channel with the caption, the product link and
  the slot time, and marks the slot drafted. The drafts then take the normal
  path: image in the composer, approval, hand-off to Buffer. The plan never
  publishes anything by itself.
- Regenerating a month replaces planned slots and keeps drafted ones.
- Cost: `social.plan` in `src/lib/credits/pricing.ts`. Runs as a background
  job so it survives navigating away.

Tests: `npx tsx --test scripts/_social-plan.test.mts scripts/_social-plan-template.test.mts`.
