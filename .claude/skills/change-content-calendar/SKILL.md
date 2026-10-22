---
name: change-content-calendar
description: Use when the user wants to change the monthly social media plan - which post goes on which day or week, posting times, channels, number of new products, the double offers, theme ideas, holidays and name days, or the tone of the post texts ("промени графика на постовете", "постът в петък да е в 18:00", "добави празник", "седмица 4", "повече/по-малко постове", "текстовете на постовете").
---

# Change the monthly social content calendar

The plan on `/social/plan` is built in two layers:
- **Fixed scheme in code** (which post on which day and hour): `buildCalendar()` in `src/lib/social-calendar.ts`.
- **Texts and product picks**: one Claude call in `src/lib/social-plan.ts` (prompt `planSystemPrompt()`,
  holidays `seasonalEvents()`).

`docs/social/content-plan.md` is outdated (old Mon/Thu cadence); trust the code.

## First: is it a code change at all?

These are filled in on the `/social/plan` screen by the team, no code needed (stored in `app_settings`
via `src/app/api/social/plan/inputs/route.ts`): the bottles and prices of the 3 double offers, the zodiac
gift texts, and the week-4 note. Tell the user where to type them and stop.

## Where each thing lives

| What the user wants to change | Where |
|---|---|
| Week 1 (7 newest products, news on Wednesday 12:00) | `buildCalendar()` week 1 loop; `NEW_PRODUCTS_PER_MONTH` |
| Week 2 (zodiac gifts, woman/man alternating, Sunday reposts) | `buildCalendar()` week 2 block |
| Week 3 (double offers Mon wine / Wed vodka / Fri whisky, Fri cocktail, Sat video) | `OFFER_SPIRITS` (day `offset`: 0 = Monday) and the week 3 block |
| Week 4+ (not defined yet, shows a placeholder) | the `else` branch that pushes `defined: false` in `buildCalendar()` |
| Posting hour (Sofia time) | the 3rd argument of `add(week, offset, hour, ...)` in `buildCalendar()` |
| Channels per format | `channelsForKind()` |
| Theme ideas and their months | `THEME_IDEAS` |
| Holidays, name days, Black Friday etc. | `seasonalEvents()` in `src/lib/social-plan.ts` |
| Tone/rules of the post texts | `planSystemPrompt()` in `src/lib/social-plan.ts` |
| The week titles and descriptions shown on screen | the `weeks.push({... title, description })` texts at the end of `buildCalendar()` |

## Steps

1. Print the current plan for the affected months (no database, no AI, no cost):
   ```bash
   npx tsx scripts/_social-plan-print.mts 2026-11 2026-12
   ```
2. Make the change. Keep the rules that are already in `planSystemPrompt()` (no emoji, no long dashes,
   no "алкохол", nobody under 25, never invent products or news, "Консумирай отговорно" and links are
   added automatically). Update the week title/description texts and the header comment of
   `social-calendar.ts` so the screen and the code tell the same story.
3. Adding a brand-new post type (a new value in `CalendarSlotType`) is bigger: find every place that handles
   types with `grep -rn "zodiac_woman" src` and handle the new type in each. Say so to the user.
4. Print again and compare with step 1. Read the output like the user would: right days, right hours, no gaps.
5. Tests: `npx tsx --test scripts/_social-plan.test.mts`. If a test fails because the rule changed on
   purpose, update the expectation and mention it in the summary.
6. Release with the `safe-release` skill. In the Bulgarian summary explain:
   - already saved plans do not change by themselves; the new scheme applies when someone presses
     "Нов план" for a month (it replaces only slots that are still "planned", drafted ones stay);
   - nothing is published automatically: every post still goes through approval and then Buffer.
