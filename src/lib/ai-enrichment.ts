/**
 * AI catalog enrichment: rewrite a product's scraped marketing blurb as an
 * expert, SEO-aware Bulgarian product description.
 *
 * Used by /api/catalog/enrich. Two complaints shaped this prompt:
 *   1. Frina's original: the scraped copy reads like "buy now!" SEO spam.
 *   2. The v1 overcorrection: pure tasting-note прose, 60–120 words, product
 *      name banned — stylish but THIN (search engines treat <100-word product
 *      pages as low-value), generic (could describe any premium vodka), and
 *      it discarded the original's verifiable facts (history, ingredients),
 *      which are precisely the unique content that ranks AND reads richer.
 *
 * v2 contract (per drinks-ecommerce SEO research, 2026):
 *   - 150–250 words, 3–4 short paragraphs — the A/B-tested sweet spot
 *   - product name + category term appear naturally (front-loaded, 1–2×)
 *   - verifiable facts from the ORIGINAL description are preserved, never
 *     invented — the original is the fact source, not spam to discard
 *   - tasting profile + serving/pairing stay (long-tail: "с какво се пие X")
 *   - 1–2 real Bulgarian search phrases (Google Autocomplete) woven in only
 *     where natural — no stuffing
 *   - the bans that fixed Frina's complaint remain: no "Купи СЕГА", no
 *     exclamation marks, no health claims, no invented stats/awards
 *
 * v3 adds the CloudCart SUBHEADING (short_description, shown right under the
 * product title on the storefront). Every existing product in the shop follows
 * one convention — category word + Cyrillic-transliterated name + volume + ABV
 * („Уиски Аберлор 10 г. Форест Ризърв 700 мл 40%“) — so the model produces it
 * in the SAME call via a marker first line („ПОДЗАГЛАВИЕ: …“), parsed off
 * fail-soft: no marker → subheading null, whole text stays the description.
 */
import { autocomplete } from "@/lib/blog-keywords";
import { callClaude } from "@/lib/anthropic";
import { stripEmDashes } from "@/lib/sanitize";

const MODEL = "claude-sonnet-4-6";

export type EnrichInput = {
  name: string;
  category: string | null;
  brand_name: string | null;
  original_description: string | null;
  /** Real search phrases to weave in (optional, best-effort). */
  keywords?: string[];
};

const SYSTEM_PROMPT = `Ти си експерт-дегустатор и опитен e-commerce редактор. Пишеш описания на спиртни напитки, вина и шоколад за български онлайн магазин — едновременно красиви за ценители и оптимизирани за търсачки.

ФОРМАТ НА ОТГОВОРА:
Първият ред е ВИНАГИ подзаглавие във вида:
ПОДЗАГЛАВИЕ: <категорийна дума> <име на продукта на кирилица> <обем> <алкохолен процент>
След него остави празен ред и напиши описанието.

ПРАВИЛА ЗА ПОДЗАГЛАВИЕТО (то се показва под заглавието на продуктовата страница):
- Транслитерирай латинското име на кирилица по звучене, така че да се чете като дума (Aberlour → Аберлор, Glenfiddich → Гленфидих, Passion → Пешън). Самостоятелни числа за възраст/година и обозначения като VSOP, XO остават както са (Glenfiddich 12 → Гленфидих 12 г.). Но когато цифра е част от името и се чете като дума, я предай по звучене (2nite → Тунайт, а не 2найт).
- Категорийната дума е една (Уиски, Водка, Джин, Ром, Коняк, Вино…); пропусни я, ако името вече започва с нея.
- Обемът във вида „700 мл“ или „1 л“ и процентът във вида „40%“ — САМО ако присъстват в подадените данни (име, спецификации, описание). Никога не ги измисляй; липсват ли, просто ги пропусни.
- Един ред, до 100 знака, без HTML, без точка накрая, без удивителни.
- Примери: „Уиски Гленфарклас Пешън Шери Каск 700 мл 46%“, „Водка Пепеша Томи Гън 1 л 40%“.

СТРУКТУРА НА ОПИСАНИЕТО (3–4 къси абзаца, разделени с празен ред; 150–250 думи общо):
1. Водещ абзац: какво е продуктът и за кого е. Първото изречение съдържа името на продукта (без обема/процента) и категорията с естествени думи (напр. „руска водка“, „шотландско уиски“). Без рекламен патос.
2. Вкусов профил: нос, небце, финал — конкретика, не общи суперлативи.
3. Факти (САМО ако ги има в подаденото текущо описание): история, година, съставки, производство, регион, отличия. Запази проверимите факти — те правят описанието уникално. Ако няма факти в източника, пропусни този абзац.
4. Сервиране и съчетаване: как се поднася, с какво върви на масата, повод (подарък, празник) ако е уместно за категорията.

SEO ПРАВИЛА:
- Името на продукта се споменава 1–2 пъти общо, естествено (веднъж в първото изречение).
- Категорийната дума/фраза се появява 1–2 пъти.
- Ако са подадени реални търсени фрази, вплети 1–2 от тях БУКВАЛНО и САМО там, където звучат напълно естествено. Никога не изброявай фрази механично.
- Никакво повтаряне за плътност — пиши за читателя, не за робота.

ЗАБРАНИ (твърди):
- НИКОГА не измисляй факти: години, награди, съставки, проценти, статистики. Фактите идват само от подаденото текущо описание.
- Без „Купи СЕГА“, „на ТОП цена“, „DrinkBring“, смайлита, удивителни, ВСИЧКИ ГЛАВНИ БУКВИ.
- Без лечебни свойства, без съвети за дозиране.
- Без дълго тире (—). Свързвай изреченията със запетая или скоби.
- Без клишета: „синоним на изисканост“, „истински ценители“, „неподражаем“, „идеалният избор“, „в днешния забързан свят“.

Връщай само реда ПОДЗАГЛАВИЕ, празен ред и текста на описанието — без обяснения, без други префикси, без markdown.`;

function buildUserPrompt(p: EnrichInput): string {
  const lines = [
    `Продукт: ${p.name}`,
    p.brand_name ? `Бранд: ${p.brand_name}` : null,
    p.category ? `Категория: ${p.category}` : null,
    p.keywords?.length
      ? `Реални търсени фрази (вплети 1–2 само ако пасват естествено): ${p.keywords.join(" · ")}`
      : null,
    "",
    "Текущо описание — ИЗТОЧНИК НА ФАКТИ (запази проверимото, махни рекламния тон):",
    p.original_description?.trim() || "(няма — пропусни фактологичния абзац)",
    "",
    "Напиши подзаглавието и новото описание според формата, структурата и правилата.",
  ];
  return lines.filter((l) => l !== null).join("\n");
}

/**
 * Best-effort long-tail mining for ONE product: 2 autocomplete queries
 * (brand + "category-head brand"), ≤6 suggestions, fail-soft to []. Adds
 * ~1s per product to an enrich run that spends ~10s per Claude call.
 */
const CATEGORY_HEADS = [
  "уиски", "водка", "джин", "ром", "текила", "коняк", "бренди", "ликьор",
  "ракия", "вино", "шампанско", "просеко", "узо", "мастика", "шоколад",
];

export async function mineProductKeywords(
  name: string,
  brand: string | null,
  category: string | null,
): Promise<string[]> {
  const catLow = (category ?? "").toLowerCase();
  const head = CATEGORY_HEADS.find((h) => catLow.includes(h));
  const brandLow = (brand ?? "").trim().toLowerCase();
  const queries: string[] = [];
  if (brandLow) {
    queries.push(brandLow);
    if (head) queries.push(`${head} ${brandLow}`);
  } else if (head) {
    // no brand — fall back to the first significant name token
    const tok = name.toLowerCase().split(/\s+/).find((t) => t.length > 3 && t !== head);
    if (tok) queries.push(`${head} ${tok}`);
  }
  if (queries.length === 0) return [];
  try {
    const results = await Promise.all(queries.map((q) => autocomplete(q)));
    const seen = new Set<string>();
    const out: string[] = [];
    for (const list of results) {
      for (const raw of list) {
        const kw = raw.trim().toLowerCase();
        // keep on-brand suggestions only; drop pure navigational noise
        if (!seen.has(kw) && kw.length <= 50) {
          seen.add(kw);
          out.push(kw);
        }
        if (out.length >= 6) return out;
      }
    }
    return out;
  } catch {
    return [];
  }
}

export type AiProductCopy = {
  description: string;
  /** Shop-convention subheading (CloudCart short_description), or null when
   *  the model skipped the marker line — callers treat it as optional. */
  subheading: string | null;
};

/**
 * One line, plain text, ≤120 chars: the shape CloudCart's subheading renders
 * well at (live catalog maxes out around 100). Applied to model output AND to
 * operator-edited text arriving at the API routes, so no path can push HTML or
 * a multi-line blob into short_description.
 */
export function normalizeSubheading(s: string | null | undefined): string | null {
  if (!s) return null;
  const line = s
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!\s]+$/, "");
  if (!line) return null;
  return line.length > 120 ? line.slice(0, 120).trimEnd() : line;
}

const SUBHEADING_MARKER = /^ПОДЗАГЛАВИЕ:\s*(.*)$/iu;

export async function generateAiDescription(p: EnrichInput): Promise<AiProductCopy> {
  const text = stripEmDashes(
    await callClaude({ system: SYSTEM_PROMPT, user: buildUserPrompt(p), model: MODEL }),
  ).trim();
  const lines = text.split("\n");
  const m = SUBHEADING_MARKER.exec(lines[0]?.trim() ?? "");
  if (!m) return { description: text, subheading: null };
  return {
    description: lines.slice(1).join("\n").trim(),
    subheading: normalizeSubheading(m[1]),
  };
}

/* ---------------------------------------------------------------------------
   Refine: improve an EXISTING description in place.

   Powers the "Подобри с AI" button in the catalog review modal. Unlike
   generation (which writes from scratch off name/category/scraped blurb), this
   takes the operator's current text and polishes it — same quality contract
   and the same hard bans, but the job is "make this better", not "start over".
   No keyword mining: the base text already carries the SEO from generation, and
   the button is meant to be a snappy one-click.
--------------------------------------------------------------------------- */
export type RefineInput = {
  name: string;
  category: string | null;
  brand_name: string | null;
  /** The description to improve — the operator's current editor text. */
  current_description: string;
  /** Optional operator instruction steering the rewrite (e.g. „по-кратко“). */
  instruction?: string | null;
};

const REFINE_SYSTEM_PROMPT = `Ти си експерт-дегустатор и опитен e-commerce редактор. Получаваш ВЕЧЕ СЪЩЕСТВУВАЩО описание на спиртна напитка, вино или шоколад за български онлайн магазин и трябва да го ПОДОБРИШ — по-ясно, по-стегнато, по-добре оптимизирано за търсачки, без да губиш стойност.

ЦЕЛ: върни подобрена версия на СЪЩОТО описание, не ново описание от нулата.

Ако редакторът подаде ИЗРИЧНО УКАЗАНИЕ какво да се промени, изпълни го с приоритет — стига да не нарушава твърдите забрани по-долу.

ЗАПАЗИ:
- Всички проверими факти от подаденото описание (история, година, съставки, регион, отличия). Не ги махай и не измисляй нови.
- Смисъла и духа на оригинала, освен ако не нарушават правилата по-долу.

ПОДОБРИ:
- Структура: 3–4 къси абзаца, разделени с празен ред; 150–250 думи общо.
- Първият абзац започва с името на продукта (без обема/процента) и категорията с естествени думи (напр. „шотландско уиски“).
- Вкусов профил: нос, небце, финал — конкретика вместо общи суперлативи.
- Сервиране и съчетаване, ако липсват и са уместни за категорията.
- Четимост: махни повторения, празнодумие и тромави изречения.

SEO:
- Името на продукта 1–2 пъти общо, естествено. Категорийната дума/фраза 1–2 пъти.
- Без натрупване на ключови думи за плътност — пиши за читателя.

ЗАБРАНИ (твърди):
- НИКОГА не измисляй факти: години, награди, съставки, проценти, статистики.
- Без „Купи СЕГА“, „на ТОП цена“, „DrinkBring“, смайлита, удивителни, ВСИЧКИ ГЛАВНИ БУКВИ.
- Без лечебни свойства, без съвети за дозиране.
- Без дълго тире (—). Свързвай изреченията със запетая или скоби.
- Без клишета: „синоним на изисканост“, „истински ценители“, „неподражаем“, „идеалният избор“, „в днешния забързан свят“.

Връщай само текста на подобреното описание — без обяснения, без префикси, без markdown.`;

function buildRefinePrompt(p: RefineInput): string {
  const instruction = p.instruction?.trim();
  const lines = [
    `Продукт: ${p.name}`,
    p.brand_name ? `Бранд: ${p.brand_name}` : null,
    p.category ? `Категория: ${p.category}` : null,
    instruction
      ? `\nИЗРИЧНО УКАЗАНИЕ ОТ РЕДАКТОРА (изпълни го с приоритет): ${instruction}`
      : null,
    "",
    "Описание за подобряване:",
    p.current_description.trim(),
    "",
    instruction
      ? "Приложи указанието и върни подобрената версия според структурата и правилата."
      : "Върни подобрената версия според структурата и правилата.",
  ];
  return lines.filter((l) => l !== null).join("\n");
}

export async function refineAiDescription(p: RefineInput): Promise<string> {
  const text = await callClaude({ system: REFINE_SYSTEM_PROMPT, user: buildRefinePrompt(p), model: MODEL });
  return stripEmDashes(text);
}
