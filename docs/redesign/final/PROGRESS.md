# Redesign — production pages (chosen directions)

One polished page per screen, rebuilt from the picked sketch direction (treated as
*loose inspiration with known flaws*), on the "Хартия" kit (`../kit.css`), applying the
ui-ux-pro-max quality rules (vector icons, tabular numerals, visual hierarchy, focus
states, reduced-motion, semantic headings, honesty/freshness cues). Brand stays deferred
to Frina, colours identical across all pages, re-skin from one file when she decides.

All nine pages built and audited (render + programmatic + pixel pass, 2026-06-21).

**House typography (set in `kit.css`, applies to every page):**
- Headings/display: **Alegreya** — warm, literary serif, *full Cyrillic*.
- Body/UI: **Hanken Grotesk** — clean grotesque, *full Cyrillic*.
- Labels/data: **IBM Plex Mono**.
- ⚠️ Verified Cyrillic coverage via the Google Fonts API. Avoid Fraunces/Lora-default/Inter: Fraunces has **no Cyrillic** (silently falls back to Georgia); Inter is the "AI" tell.

| # | Screen | Picked direction | Status |
|---|--------|------------------|--------|
| 1 | Пулс | 01 · Опашка (single-focus queue) | ✅ built — `final/pulse.html` |
| 2 | Каталог | 02 · Таблица (dense + batch) | ✅ built — `final/catalog.html` |
| 3 | Конкуренти | 02 · Таблица · сортируема с лента свежест | ✅ built — `final/competitors.html` |
| 4 | Социални | 04 · Композитор-фокус (пишеш, виждаш телефона) | ✅ built — `final/social.html` |
| 5 | Видео студио | 04 · Търсене напред (първо избери бутилка) | ✅ built — `final/studio.html` |
| 6 | Дайджест | 01 · Списание (редакционна колона) | ✅ built — `final/digest.html` |
| 7 | Дневник | 01 · Хронология (разказ по време) | ✅ built — `final/log.html` |
| 8 | Настройки | 04 · Състояние-напред (здраве с един поглед) | ✅ built — `final/settings.html` |
| 9 | Вход | 03 · Цял фон (витрина и плаваща форма) | ✅ built — `final/login.html` |

## Audit (2026-06-21)

Every page rendered in a headless browser and checked **programmatically** (horizontal
overflow, heading order, font-load of the Cyrillic trio, em-dash/emoji scan, dangling
icon refs, primary-CTA count, input labels) **and visually** (full-page + zoomed pixel
crops in `_shots/`). Shots: `_shots/<page>-audit.png`.

**Clean on arrival (no changes):** Конкуренти, Социални, Видео студио, Дайджест,
Настройки, Пулс, Каталог. Verified: 0 em-dashes, 0 emoji, 0 dangling icons, 0 horizontal
overflow, all three house fonts actually loaded (Cyrillic-safe), one h1 per page,
tabular-nums on data, status always paired with icon+text.

**Fixes applied during audit:**
- `log.html` — demoted the "Изнеси" button from `btn-primary` to `btn-secondary`. A
  read-only timeline shouldn't shout an oxblood CTA for Export; now matches Дайджест
  (zero primary CTA is correct for a record view).
- `login.html` — fixed heading order. The showcase tagline was `<h2>` sitting **before**
  the form's `<h1>`. Promoted the dominant tagline to `<h1>` and demoted "Вход" to `<h2>`
  (keeps its `id`/`aria-labelledby`), so the outline reads h1 → h2 and matches visual
  hierarchy. Responsive stack re-verified at 600px (no overflow, trust-stats hidden).

**Notes (intentional, not bugs):** Дайджест and Дневник carry **no** primary CTA on
purpose (read-only views); the editorial column in Дайджест is `margin:auto` centered
(content-center 1014 = column-center 1014); the login show/hide password toggle is real
working JS (swaps eye icon + `aria-pressed`/`aria-label`).

## Пулс — what changed vs the sketch
- **Fixed the desktop-width flaw**: single column → hero queue + a *quiet* companion rail (state + today's activity), queue stays the clear focus.
- **Added a priority spotlight**: the #1 task (274 underpriced) gets a richer card with a real price preview + the safety note, instead of 5 identical rows.
- **Integrated the numbers**: the cramped 4-number strip became a calm "Състояние" panel in the rail.
- **Quality pass**: Lucide SVG icons (no glyphs/emoji), tabular numerals, freshness everywhere, keyboard hints, focus rings, aria-labels, `prefers-reduced-motion`, semantic h1→h2→h3.
