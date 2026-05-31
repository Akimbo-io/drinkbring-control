# DrinkBring Control Panel — claude.design prompt set

Generated 2026-05-31. Source: live codebase map of all 9 screens.

## How to use

1. Paste **Prompt 1 (Master)** first. It builds the design system + navigation shell + home page in **2–3 distinct directions**. Pick the direction you like.
2. Then paste **Prompts 2–9**, one screen at a time. Each one tells claude.design to reuse the locked system from Prompt 1, then details that screen.
3. All visible UI copy is **Bulgarian (bg-BG)**. The prompts are written in English (clearer for the model); the *output strings* it should render are given in Bulgarian inside each prompt.
4. If claude.design loses context between prompts, the "SYSTEM (carry over)" block at the top of each per-screen prompt re-establishes the rules.

Screens: 1 Пулс (home) · 2 Каталог · 3 Конкуренти · 4 Социални · 5 Видео студио · 6 Поща · 7 Експорт · 8 Настройки · 9 Login.

---

## PROMPT 1 — Master: design system + app shell + home page

```
ROLE
You are a senior product designer. Design a production-grade internal operations dashboard with exceptional craft. Avoid generic "AI SaaS" output. Commit to real design decisions and explain them.

PRODUCT
DrinkBring is a premium online alcohol shop in Bulgaria (whisky, sake, spirits, wine), ~3,059 products, running on the CloudCart platform. This is the internal control panel a tiny team uses to run the whole business: product catalog, competitor price tracking, social content, AI video generation, email triage, B2B export leads, and integration settings.

USERS (design for these two)
- Frina — the owner. Non-technical. She is the PRIMARY persona. The interface must feel obvious, calm and guiding; never make her feel she has to "operate software". Treat labels as plain intent, not jargon.
- Plamen — the manager. Works the email inbox and export deals. When he is in a queue he wants speed and information density.
Single team, single shop. No multi-tenant, no public marketing. Used daily in an office, both midday and in the evening. The brand is premium spirits, but the work itself is data-dense operations.

SCOPE OF THIS GENERATION
Produce 2–3 DISTINCT visual directions. Each direction must include:
1. A design system: color, typography, spacing scale, elevation, core components, and all interactive states.
2. The app shell: left sidebar navigation + top bar, fully responsive (desktop + mobile drawer).
3. The home page "Пулс" (spec below).
Make the directions genuinely different in mood and structure, not the same layout recolored. I will choose one direction; every later screen reuses it.

DESIGN SYSTEM REQUIREMENTS
- Color in OKLCH. Never pure #000 or #fff; tint neutrals slightly toward each direction's brand hue. Pick a deliberate color strategy per direction and state it.
- Decide light vs dark per direction on purpose, from the scene (a non-technical owner glancing at the day's priorities in an office, plus a manager grinding an inbox). Do not default.
- Typographic hierarchy with ≥1.25 ratio between steps; body measure ≤75ch; use weight + scale, not color, for emphasis.
- Vary spacing for rhythm. Do not give every block identical padding. Use cards only where they are the best affordance; never nest cards.
- Motion: ease-out (quart/quint/expo), no bounce/elastic; never animate layout properties.
- Define states for every component: default, hover, focus-visible, active, disabled, loading/skeleton, empty, error.

ANTI-CLICHÉ (important)
The obvious move for an alcohol/spirits brand is "dark + gold/brass + serif". The current app already does exactly that and it reads as generic. At least ONE direction must break fully from dark+gold. Do NOT use: gradient text (background-clip:text), glassmorphism as a default, colored left-border stripes on cards/rows/alerts, endless identical icon+heading+text card grids, the giant-number hero-metric template, or modals as a first resort (prefer inline / progressive disclosure). No em dashes in any copy.

APP SHELL SPEC
Left sidebar, three labeled groups:
  Операции:  Пулс (home), Каталог, Конкуренти
  Растеж:    Социални, Видео студио (small badge "ново"), Експорт
  Инструменти: Поща, Настройки
Brand mark: "DrinkBring" wordmark with a small "Control" tag. Active nav item clearly distinct (not via a left stripe — find a better treatment).
Top bar: global search (placeholder "Търси продукт, конкурент, имейл", show a ⌘K hint), a BG/EN language toggle, a notifications control, and a user menu (avatar from the email's first letter, the email, role label "Owner", and a working "Изход"/sign-out). Small footer note in the sidebar: "Сесия защитена".
Mobile: sidebar collapses into a drawer; top bar keeps search + user menu.

HOME PAGE "ПУЛС" SPEC
Header: eyebrow "Пулс"; H1 "Добре дошла, Фрина"; subtitle "Това, което си струва вниманието ти днес: каталог, конкуренти и нови сделки."; actions: secondary "Този месец", primary "Дай ми сценарий".
Four KPIs (give them visual hierarchy, do NOT make them four identical tiles):
  - Активни продукти — 3 059 — hint "от CloudCart"
  - Чакат качване — 42 — hint "AI описания, неизпратени към CloudCart"
  - Под цената ни — 11 — hint "конкуренти ни бият днес" (this is a warning state)
  - Експорт лидове — 7 — hint "отворен пайплайн"
Work area below the KPIs (lay out with intent, not a uniform grid):
  - "Конкурентна цена днес" + link "Виж всички →". Compact table: Продукт | Нашата | Най-ниска у конкурента | Разлика | action "Изравни". Sample rows:
      Nikka Taketsuru | 189,00 лв | 175,00 лв · WhiskyShop | −14,00 лв
      Hibiki Harmony | 459,00 лв | 470,00 лв · DrinkMart | +11,00 лв
      Yamazaki 12 | 720,00 лв | 699,00 лв · BarLux | −21,00 лв
  - "Календар на съдържанието" + "Следващите 7 дни" + link "Открий →". List of upcoming posts: channel icon + date/time + caption (2 lines) + status badge ("чернова"/"насрочен").
  - "Каталог": an enrichment progress bar with "2 040 / 3 059 готови" and a percentage, plus button "Стартирай AI обогатяване".
  - "Експорт сделки": top markets list — Германия · 4 лида · €12k; Франция · 2 · €5k; Полша · 1 · €3k — plus button "Към експорт".
  - "Поща на Пламен": three numbers Спешни 3 / Чернови 5 / Общо 28, plus button "Отвори поща".
Show the empty-state version of each work block as well.

COPY & FORMAT
All visible text in Bulgarian (bg-BG). Use the exact strings above. Numbers in bg-BG format (e.g. 3 059, 189,00). Retail currency "лв", export currency "€".

DELIVERABLES
For each direction: the token set (color/type/space/motion), the app shell, and the Пулс page at desktop width plus a note on the mobile layout. Briefly annotate the 3–4 decisions that make this direction right for a non-technical owner running a premium-spirits operation.
```

---

## PROMPT 2 — Каталог (Catalog)

```
SYSTEM (carry over)
Reuse the locked design system, app shell, navigation, components, color, type and motion from the master. Active nav item: Каталог. All copy in Bulgarian (bg-BG). Same anti-cliché rules: no left-stripe borders, no gradient text, no glassmorphism-by-default, modals only when truly needed.

SCREEN: КАТАЛОГ — product management
Purpose: Frina monitors the ~3,059 products synced from CloudCart, runs AI rewriting of product descriptions, and approves each rewrite before it is pushed live to the shop. Nothing is automatic; every push is operator-initiated.

HEADER
Title "Каталог", subtitle about products synced from CloudCart. Actions: secondary "Импортирай CSV", and a sync status line: "Последна синхронизация: преди 2 ч · 3 059 продукта" with a "Синхронизирай" action.

KPIs
Общо активни 3 059 · Налични 2 410 · Изчерпани 649 · Категории 12.

PENDING-PUSH PANEL (show when items await approval; design both states)
A focused list above the table: per item — product name, CloudCart id, "обогатено преди 1 ч", a state badge ("LIVE" when push is enabled, else "симулация"), and a "Прегледай" action that opens an approval view.

APPROVAL VIEW (used by "Прегледай")
Side-by-side: current live shop text vs AI-proposed text, with the proposed text editable (textarea + character count). Two actions: "Симулирай" (dry run) and "Одобри и качи" (push). Prefer an inline panel/drawer over a hard modal if it reads better.

MAIN TABLE (50 rows/page, paginated)
Columns: select checkbox | Продукт (thumbnail + name + SKU) | Категория | Марка | Цена (e.g. 189,00 лв) | Наличност badge | action "Отвори". Availability badge states: Налично (positive), Изчерпано (negative), Предв. поръчка, Спряно.
Sample rows:
  Nikka Taketsuru Pure Malt | Уиски | Nikka | 189,00 лв | Налично
  Hibiki Harmony | Уиски | Suntory | 459,00 лв | Изчерпано
  Akashi White Oak | Уиски | Akashi | 132,00 лв | Налично
  Hakushu 12 | Уиски | Suntory | 690,00 лв | Предв. поръчка

CONTROLS
Search ("Търси по име, SKU или марка"), category filter pills (top 12 categories, show counts), availability filter, a "Изчисти филтрите" link when active, sortable columns (name, price, availability, enrichment status), and pagination. Add a working bulk-action bar when rows are selected (bulk: обогати, качи, маркирай като спряно) — the current build only renders checkboxes with no actions, so design the action bar.

SIDEBAR
- Топ категории (top 8 + counts)
- Топ марки (top 8 + counts)
- AI обогатяване: "1 019 продукта чакат описание", a progress ratio, and "Стартирай AI обогатяване" (show the running state with live "готови X / Y").

STATES
Empty: "Все още няма продукти". Loading: skeleton rows. Enrichment running: progress + count. Push result: success / simulation / error feedback.

AVOID / IMPROVE
Give the table an image-preview affordance, inline sort, and the bulk-action bar — these are missing today. Keep it scannable at 50 dense rows for a non-technical owner.
```

---

## PROMPT 3 — Конкуренти (Competitors)

```
SYSTEM (carry over)
Reuse the locked design system and shell. Active nav: Конкуренти. Bulgarian copy. Same anti-cliché rules.

SCREEN: КОНКУРЕНТИ — price intelligence
Purpose: daily price comparison of our products against ~12 Bulgarian online alcohol retailers. Frina sees who undercuts us, by how much, our rank in the price tier, and how confident the match is.

HEADER
Title "Конкуренти", subtitle about tracked shops. Actions: secondary "Свали отчет", primary "Сравни сега". Also a "Категория" filter control.

KPIs
Под нашата цена 11 · Над нашата цена 28 · Следени продукти 39 · Източници (магазини) 12.

MAIN TABLE (sortable, searchable, paginated)
Columns: Продукт (name + SKU, links to our page) | Нашата цена | Най-ниска у конкурента (links to competitor page) | Магазин (name + match-confidence badge) | Разлика (badge: negative/red when undercut, positive/green when we're cheaper) | Позиция (our rank, e.g. "2 / 5") | action "Сравни".
Match-confidence badge: high ≥70% (positive), medium ≥55% (caution), low <55% (neutral). Add a tooltip explaining how the match was computed (name + volume).
Sample rows:
  Nikka Taketsuru | 189,00 лв | 175,00 лв · WhiskyShop | 92% | −14,00 лв | 3 / 5
  Yamazaki 12 | 720,00 лв | 699,00 лв · BarLux | 78% | −21,00 лв | 2 / 4
  Hibiki Harmony | 459,00 лв | 470,00 лв · DrinkMart | 61% | +11,00 лв | 1 / 6

SIDEBAR
- Следени магазини: each shop with an active/inactive status dot, name, domain, and last-scrape time. Empty state "Няма добавени магазини". Allow toggling a shop active/inactive.
- Правила за реакция: a short editable rule list (e.g. "Изравни ако разликата < 5 лв", "Сигнал ако сме извън топ 5", "Вдигни цена ако сме единствен продавач") + "Настрой правила". Today these are hardcoded; design them as editable.

ADD (missing today, design it)
A per-product expand/drawer showing ALL competitors' prices for that product (not just the lowest), and a small price-history sparkline (we store full history). Search by product name/SKU.

STATES
Empty "Все още няма данни за конкурентни цени". Loading skeleton. Scrape-in-progress indicator on "Сравни сега".
```

---

## PROMPT 4 — Социални (Social)

```
SYSTEM (carry over)
Reuse the locked design system and shell. Active nav: Социални. Bulgarian copy. Same anti-cliché rules.

SCREEN: СОЦИАЛНИ — content planning & publishing
Purpose: draft, schedule and publish posts to Facebook, Instagram, TikTok, YouTube and Viber. AI generates the visual creative. Flow: draft → одобри → насрочи → публикувай.

HEADER
Title "Социални", actions: secondary "Календар", primary "Нов пост".

KPIs
Готови за публикуване (одобрени + насрочени) · Чернови · Обхват този месец (placeholder "—" until data) · Спестени часове ("—").

PRIMARY VIEW — add a calendar/timeline (missing today)
Design a week/month calendar (or kanban by status) showing scheduled posts in their slots, because "Календар" is currently a dead button and Frina needs to SEE the schedule. Below or alongside it, the post queue.

POST CARD
Channel icon (facebook/instagram/tiktok/youtube/viber), status badge (чернова / одобрен / насрочен / публикуван / неуспешен), caption (first line as title + body), the creative image (correct platform aspect: 9:16 for reels/stories, 1:1 or 16:9 for feed), and the time ("31 май, 18:30" or "Чернова").
Actions: "Редактирай", "Одобри" (only on чернова), "Дублирай", and generate/regenerate creative ("Генерирай" / "Регенерирай") with a tasteful loading state for AI generation and an "AI генерирано" marker on the result.

COMPOSE (missing today, design it)
A compose panel/drawer: caption editor, channel multi-select, schedule picker, creative generate, and a per-channel preview (how the post looks on Instagram vs Facebook). Prefer a side drawer over a blocking modal.

SIDEBAR
- Тон на марката (editable voice rules): "Експертно, но не високомерно", "Истории за дестилации, не маркетингови клишета", "Препоръки за хранене, не повод" + "Настрой тон".
- Hook тест: avg hook score ("—" until data).

STATES
Empty "Все още няма публикации". Make the неуспешен (failed) state clearly distinct from чернова (today they look the same) and give it a "Опитай пак" retry. Add a status filter (Канал + Статус), currently non-functional.
```

---

## PROMPT 5 — Видео студио (Studio)

```
SYSTEM (carry over)
Reuse the locked design system and shell. Active nav: Видео студио (badge "ново"). Bulgarian copy. Same anti-cliché rules.

SCREEN: ВИДЕО СТУДИО — AI video generation
Purpose: pick a product and generate a short vertical 9:16 video (15–30s) with AI narration (Bulgarian), images, music and captions. Jobs render server-side and appear in a history grid.

HEADER
Title "Видео студио", subtitle about AI-generated reels for products.

PRODUCT PICKER (top)
A row/grid of ~9 AI-curated products: thumbnail, name, category, price (e.g. 189,00 лв). Each card has "Генерирай видео"; if a video already exists, badge "видео готово" + "Виж / генерирай пак".

GENERATION VIEW (the core moment — design it richly)
When generating, show a 9:16 preview frame with a 5-step progress pipeline:
  1 Сценарий  2 Кадри  3 Глас  4 Музика и монтаж  5 Надписи
Current step = animated; done = check; upcoming = dim. Show per-step progress like "Кадри 3 / 8". Add (missing today) a storyboard/script preview so Frina can read the narration beats before/while it renders. Prefer an inline expanding panel over a hard modal.
On done: a 9:16 video player with controls, "Свали" and "Отново".
On error: clear message + blurred poster + "Опитай пак".

JOB HISTORY (grid, newest first, paginated)
Each job: poster thumbnail, product name, status badge (Готово / Генерира / В опашка / Грешка / Прекратено), beats count, duration ("0:23" / "45с"), created time, and "Виж" / "Свали" when ready. Failed jobs show the error text.
Add (missing today): live status refresh while a job renders, a beats/length control, and per-job delete/archive.

STATES
Empty "Все още няма генерирани видеа". Queued/running/ready/failed/cancelled all visually distinct.
```

---

## PROMPT 6 — Поща (Mail)

```
SYSTEM (carry over)
Reuse the locked design system and shell. Active nav: Поща. Bulgarian copy. Same anti-cliché rules — in particular, the current build marks urgent mail with a red LEFT-BORDER STRIPE; do NOT use that. Signal urgency another way (badge, background tint, leading icon, ordering).

SCREEN: ПОЩА — AI inbox triage for Plamen
Purpose: Gmail inbox where AI categorizes each message, scores importance, and drafts replies. Plamen scans urgent first, reviews/edits the AI draft, replies, archives.

HEADER
Title "Поща", subtitle "Подреден от AI". Actions: secondary "Синхронизирай", primary "Свържи Gmail".

KPIs
Спешни (жалби или важност ≥ 1) · Чернови готови (има AI чернова) · Архивирани · Общо.

MESSAGE LIST (sorted: importance desc, then newest)
Each message: sender name (+email), category badge, subject (or "(без тема)"), an AI summary line, relative time ("преди 5 мин", "преди 2 ч"). Urgent items emphasized (NOT via left stripe).
Category badges: Поръчка (info), Доставчик (caution), Жалба (negative), Запитване (positive), Маркетинг (neutral), Друго (neutral).
Actions per message: "Прегледай чернова" (when an AI draft exists), else "Отговори"; plus "Отвори" (in Gmail) and "Архив".
Sample rows:
  Доставчик "Винарна Тодоров" — Жалба — "Закъсняла доставка, клиент чака" — преди 12 мин — спешно
  Мария Петрова — Запитване — "Имате ли Yamazaki 18 в наличност?" — преди 1 ч
  Booking.com — Маркетинг — "Промо за партньори" — преди 3 ч

DRAFT REVIEW (used by "Прегледай чернова")
Inline panel/drawer: original message body (readable in-app, not only in Gmail) + the editable AI draft + Plamen's signature (Пламен Костов / Управител, DrinkBring.com / +359 888 555 222) + "Изпрати". Allow overriding the AI category and importance here.

SIDEBAR
- AI категории: breakdown counts (Жалби, Доставчици, Запитвания, Поръчки, Маркетинг) + "Правила за категоризация".
- Подпис на Пламен (editable) + "Промени подписа".

CONTROLS
Wire the "Категория" filter and "Търси" search (dead today). Add bulk archive.

STATES
Empty "Входящата кутия е празна". Loading skeleton.
```

---

## PROMPT 7 — Експорт (Export)

```
SYSTEM (carry over)
Reuse the locked design system and shell. Active nav: Експорт. Bulgarian copy. Same anti-cliché rules.

SCREEN: ЕКСПОРТ — B2B export-lead pipeline
Purpose: manage B2B buyer leads for export markets. AI finds and qualifies leads; the operator advances them through stages and tracks pipeline value by market.

HEADER
Title "Експорт", actions: secondary "Свали CSV", primary "Намери лидове".

KPIs
Активни (не спечелени/загубени) · В преговори · Потенциал (sum of value, e.g. €20k) · Спечелени.

PRIMARY VIEW
Offer both a stage kanban (Нов · Квалифициране · Изпратена мостра · В преговори · Затворен · Загубен) AND a table — pick whichever your direction makes cleanest; the kanban is missing today and helps Frina see the funnel.
Lead table/columns: Компания (+ market under it) | Контакт (име + имейл) | Етап badge | Стойност (€, right-aligned) | Следващо действие + дата | action "Пиши" (on Нов) / "Отвори".
Stage badge tones: Нов (neutral), Квалифициране (caution), Изпратена мостра (info), В преговори (warning), Затворен (positive), Загубен (neutral/muted).
Sample rows:
  Spirits Import GmbH · Германия | Klaus Berger · klaus@... | В преговори | €8 000 | Изпрати оферта · 2 юни
  Nordic Drinks AB · Швеция | Anna Lind · anna@... | Изпратена мостра | €5 000 | Обади се · 4 юни
  Cave de Paris · Франция | Luc Martin · luc@... | Нов | €3 000 | Първи контакт · 1 юни

LEAD DETAIL (used by "Отвори" — missing today, design it)
Drawer/page: company + contact (incl. phone), stage selector, value, notes, next action + date, and the email/outreach history with this lead. Add an outreach compose with editable hooks.

SIDEBAR
- Топ пазари: Германия 4 · €12k; Швеция 2 · €5k; Франция 1 · €3k.
- Шаблон за контакт (editable hooks): "Кратко въведение, единствена реколта", "Цена FOB Бургас, минимум 12 каси", "Линк към продуктов каталог" + "Редактирай".

CONTROLS
Wire the "Етап" filter (dead today). Add bulk stage update and CSV export.

STATES
Empty "Все още няма лидове". Loading skeleton.
```

---

## PROMPT 8 — Настройки (Settings)

```
SYSTEM (carry over)
Reuse the locked design system and shell. Active nav: Настройки. Bulgarian copy. Same anti-cliché rules.

SCREEN: НАСТРОЙКИ — integrations & access
Purpose: connect and monitor integrations. API keys live server-side only and are never shown. Frina sees connection status and can trigger a CloudCart resync. Team access is planned.

HEADER
Eyebrow "Настройки", title "Връзки и достъп", subtitle "Свържи CloudCart, Gmail и платените канали тук. Ключовете се пазят само на сървъра." Action: secondary "Тествай всички".

INTEGRATION SECTIONS (grouped cards)
  Магазин и каталог: CloudCart, Supabase
  AI и автоматизация: Anthropic, OpenAI
  Поща: Gmail
  Социални канали: Instagram Graph, Facebook Pages, TikTok Business
Each integration row: icon, name, a meta line (e.g. "Claude 4.x — описания, копи, преводи"), a status badge, a detail line, a short description, and the right action.
Status badges: Свързан (positive), Чака свързване (caution), Липсва ключ (neutral), Грешка (negative).
Detail examples: CloudCart "3 059 продукта · лимит 60/мин". 
Actions: "Свържи" when not connected; "Настрой" when connected; CloudCart also gets "Синхронизирай сега" with a streaming progress state ("страница 1/2 · 150 обновени → готово · 250 обновени за 45с").

TEAM SECTION (full-width)
"Екип" — access via Supabase Auth + RLS. Today it's a stub: "Екипният достъп още не е свързан" with a disabled "Покани член (скоро)". Design the stub clearly, and also design what the connected team list/invite would look like.

ADD (missing today)
A connect flow for OAuth integrations (a connect panel), a "Тествай всички" result summary, and a small CloudCart sync history (time · count · duration).

STATES
Per-integration: connected / configured / missing / error / syncing. Keep the page calm and reassuring for a non-technical owner — emphasize "what's working" over technical detail.
```

---

## PROMPT 9 — Login

```
SYSTEM (carry over)
Reuse the locked design system (color, type, brand mark, motion) from the master. Bulgarian copy. Same anti-cliché rules. This is the only screen WITHOUT the app shell.

SCREEN: ВХОД — sign in
Purpose: the team signs into the control panel. Supabase auth (password + magic link), with a demo mode fallback.

LAYOUT — two panes (single column on mobile)
LEFT (editorial, hidden on small screens): brand mark, a thin brass/accent rule, a display headline "Командният център за бутилирана прецизност.", a paragraph "От качване на каталог през следене на конкуренция до експортни сделки. Всичко с един екран и един екип.", a row of small channel tags (Каталог · Конкуренти · Социални · Експорт · Поща), and a footer note "сесия защитена · drinkbring.com". Make this pane feel premium and brand-led; it is the one place design may lead over function.
RIGHT (the form): H1 "Влез в командния център", subtitle "Само за екипа на DrinkBring.com.", email field (label "Имейл", placeholder "frina@drinkbring.com"), password field (label "Парола" with a small "Magic link" link beside the label), primary button "Влез", a quieter secondary "или влез в демо режим (без парола)", and a fine-print security note about RLS and short-lived tokens.

STATES
Loading on submit (spinner in "Влез"). Magic-link sent confirmation "Magic link изпратен. Провери си пощата." Error state under the form. Keep it clean and trustworthy.
```

---

## Notes for whoever builds from these

- Real nav routes: `/` `/catalog` `/competitors` `/social` `/studio` `/mail` `/export` `/settings` `/login`.
- The build already has a UI kit (Button, Card, Badge, Table, EmptyState, PageHeader, StatTile, Icons via lucide). claude.design output should map onto those primitives.
- Things flagged "missing today / design it" are dead buttons or absent views in the current code — they're the biggest UX wins: social calendar, compose panels, competitor per-product price breakdown, export kanban + lead detail, catalog bulk actions + sort, mail in-app reading + working filters, studio storyboard preview + live job status, settings connect/OAuth flow.
- One concrete fix to carry into the redesign: the mail screen currently uses a red left-border stripe for urgency — replace it (it's a flagged anti-pattern).
```
