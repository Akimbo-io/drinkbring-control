# DrinkBring blog — Publishing schedule

## Cadence (new domain — don't rush it)

- **Weeks 1–12:** **2 posts/week.** Build 2–3 complete clusters with tight internal
  linking. Expect indexing in ~30–45 days, first top-20 rankings around months 2–3.
- **Month 4+:** ramp to **3–5/week** as trust grows.
- **Never** blast daily from a cold domain — that triggers Google's scaled-content-abuse
  risk and a no-trust domain can't absorb the volume.
- **Refresh** beats raw volume over time: re-touch and expand winners, bump `updated_at`.

## When to publish

- **Two fixed slots:** **Tuesday and Thursday, ~10:00 EET.** Consistency helps crawl
  scheduling; mornings catch the day's traffic.
- Each post: AI draft → human review/edit (replace any `[ДАННИ: …]`, set real author,
  fix product links) → publish. Budget ~30–45 min of human review per post.

## 12-week seed calendar (starts June = summer → early autumn)

Each row = one post. Type: R=recipe, G=guide, L=roundup/listicle. Keyword from
`keywords.py`. Product types feed `--types-filter`.

| Wk | Tue | Thu | Cluster |
|----|-----|-----|---------|
| 1 | **5 летни коктейла за всяко парти** (R · „летни коктейли" · Джин,Ром,Текила) | **Как да изберете розе за лятото** (G · „как да изберете розе" · Розе,Пенливо) | C, B |
| 2 | **Перфектният джин-тоник** (G · „джин тоник" · Джин) | **Просеко срещу шампанско** (G · „просеко или шампанско" · Пенливо,Шампанско) | C, B |
| 3 | **Кое вино с каква храна** (G · „вино с храна" · Червено,Бяло вино) | **Мохито и още 4 коктейла с ром** (R · „коктейли с ром" · Ром) | B, C |
| 4 | **Вино за барбекю** (L · „вино за скара" · Розе,Червено) | **Маргарита у дома** (R · „маргарита рецепта" · Текила) | B, C |
| 5 | **Как да изберем уиски** (PILLAR/G · „как да изберем уиски" · Уиски) | **Евтино качествено уиски** (L · „евтино уиски" · Уиски) | A |
| 6 | **Уиски или коняк** (G · „уиски или коняк" · Уиски,Коняк) | **Аперитиви за края на лятото** (L · „аперитив" · Джин,Пенливо) | A, C |
| 7 | **Видове уиски обяснени** (G · „видове уиски" · Уиски) | **Розе и пенливо за изпращане на лятото** (L · „розе вино" · Розе,Пенливо) | A, B |
| 8 | **Ром гид: видове и с какво** (G · „видове ром" · Ром) | **Вино за подарък — как да изберем** (G · „вино за подарък" · Червено,Пенливо) | C, D |
| 9 | **Червено вино за начинаещи** (G · „червено вино за начинаещи" · Червено) | **Уиски за подарък: 7 идеи** (L · „уиски за подарък" · Уиски) | B, D |
| 10 | **Коняк: как се пие и избира** (G · „как се пие коняк" · Коняк) | **Подарък за мъж — алкохол** (L · „подарък за мъж" · Уиски,Ром,Коняк) | A, D |
| 11 | **Шоколад и вино: съчетания** (G · „шоколад и вино" · Червено,Порто) | **Порто и десертни вина** (G · „порто вино" · Порто) | E, B |
| 12 | **Есенни коктейли с уиски** (R · „коктейли с уиски" · Уиски) | **Колекционерски бутилки — какво да търсим** (G · „колекционерско уиски" · Уиски) | C, A |

That's **24 posts** across all 5 clusters, seasonally ordered (summer drinks first,
gifting + darker spirits as autumn approaches). Weeks 5 and 11 plant pillar pages the
later spokes link up to.

## Seasonal swing after week 12

- **Autumn (Sep–Nov):** червено вино, порто, ром, уиски; начало на сезона на подаръците.
- **Winter (Dec–Feb):** уиски, коняк, греяно вино, **Коледа/Нова година подаръци**
  (peak gifting — go heavy on cluster D), then **Трифон Зарезан (14 Feb)** wine content.
- **Spring (Mar–May):** розе, бели вина, джин; **8 март, Великден**.

The generator reads `--month` and auto-swaps product types + theme bank to match, so
the calendar above is just the seed — re-run `keywords.py` each quarter to refresh
titles from live autocomplete trends.

## Tracking

Keep `posts/registry.json` (status + published_at + target keyword per post). Once
Search Console has data (~30–45 days), let real queries drive the next quarter's
titles — that's the single best free keyword source once traffic exists.
