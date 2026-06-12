# DrinkBring Blog Standard (v1)

Merged from: GMB's blog rules (`feat/blog-authoring`), top GitHub SEO-writing skills
(seomachine, superseo-skills, claude-blog, seo-geo-claude-skills), and structural
analysis of VinePair / Difford's Guide / Master of Malt + Backlinko/Surfer/Semrush.
Every DrinkBring post must pass this checklist before publish.

## Universal rules (every post)

- **Length:** 1,500–2,500 words for a standard post; recipe pages min 1,200; pillar
  guides 2,500+. Never under 1,200.
- **Headings:** new H2/H3 every 200–300 words. Each H2 opens with a direct 2–3
  sentence answer to the question its heading implies (featured-snippet + AI-overview
  extraction). Never a heading named „Заключение".
- **Snippet block:** one 40–60 word direct answer immediately after the most
  important H2.
- **Quick-picks list** near the top with jump links (anchor `id`s) for any roundup.
- **Trust section:** „Как избирахме" / „Защо да ни вярвате" — selection criteria,
  who picked, on what basis. Non-negotiable E-E-A-T (the VinePair pattern).
- **Products:** 2–3 product cards per post, fixed template: image → category label →
  name → 1–2 sentence „за кого е" note → price BGN/EUR → „Купи" button. Only real
  SKUs from `products.csv`; never invented prices/facts. ABV and stats only if
  verified — otherwise omit (no `[ДАННИ]` placeholders may survive into publish).
- **FAQ section:** 3–5 real „Хората също питат" questions; answers 40–60 words,
  answer-first. (FAQPage schema when the platform allows.)
- **Keyword placement:** primary keyword in title (≤60 chars), H1, first 100 words,
  at least one H2, slug, meta description (120–160 chars). Density ≈1–2%, natural.
- **Intro formula (100–250 words):** hook (fact/scene/problem) → proof/credibility →
  promise of what the reader gets. No clichés („В днешния забързан свят…" = ban).
- **Close:** no summary; one clear next step — top-pick restatement + CTA to a
  category page + related reading.
- **Links:** 3–5 internal (product pages + category + related posts), 1–2 external
  authoritative max.
- **Paragraphs:** 2–4 sentences. Vary sentence length deliberately.
- **Images:** ~1 per 350 words, descriptive `alt` in Bulgarian.
- **Information gain:** ≥30% of the article must be specific to us — our catalog,
  our prices, our serving advice, Bulgarian context (поводи, кухня, климат) — things
  a generic AI post wouldn't contain.
- **Anti-slop:** no filler phrases („Заслужава да се отбележи", „Нека се потопим"),
  no rule-of-three padding, no uniform sentence rhythm, max ~1 дълго тире / 500 думи.

## Post-type templates

### A. Roundup / „Най-добрите X за Y" (1,800–2,800 думи, 5–12 продукта)
Intro → quick-picks list (jump links) → Как избирахме (100–180 думи) → продуктови
секции под 2–3 H2 (по цена/повод), всеки продукт H3 със 120–160 думи: tasting note,
„Най-добър за…", цена, бутон → buying-guide H2 („Какво да гледате при избор на…",
200–350 думи) → FAQ → close.

### B. Рецепта / коктейл (1,200–2,000 думи)
Intro (100–150) → рецептурна карта най-отгоре (съставки с линкове към продукти,
номерирани стъпки, чаша, гарнитура) → дълбочина по съставките (H3 на спиртна напитка
+ препоръчана бутилка от каталога) → Pro tips: „Правете / Избягвайте" → кратка
история → вариации (вътрешни линкове) → FAQ → „купи съставките" CTA.

### C. Образователен гид („Какво е X / Как да изберем X") (1,700–2,500 думи)
Intro (PAS) → директна дефиниция (50–80 думи, snippet) → 5–8 основни H2 по 200–350
думи (видове — с таблица, как се прави, как се сервира, с какво се съчетава) →
„Бутилки за начало" (3–5 продукта) → FAQ → next-step CTA.

## Seasonal + keyword rules (unchanged from the plan)
Month → season theme bank (лято: джин/розе/пенливо/коктейли; зима: уиски/коняк/
греяно вино/подаръци; Трифон Зарезан, Коледа, 8 март, Великден). One distinct
Bulgarian keyword per post from autocomplete/PAA; each post targets a different query.

## Review gate
A post ships only when: word count in range · all template sections present ·
keyword placement verified · FAQ present · 2–3 real product cards · no banned
phrases · no unverified stats. (When we build the generator, this becomes a scoring
agent that blocks below threshold — the claude-blog ≥90/100 pattern.)
