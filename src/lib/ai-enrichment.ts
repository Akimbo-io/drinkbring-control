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
import { polishProductCopy } from "@/lib/copy-polish";

const MODEL = "claude-sonnet-4-6";

export type EnrichInput = {
  name: string;
  category: string | null;
  brand_name: string | null;
  original_description: string | null;
  /** Real search phrases to weave in (optional, best-effort). */
  keywords?: string[];
  /** SKU — seeds the (stable) call-to-action variant. Falls back to the name. */
  sku?: string | null;
  /** Which expert voice to use. Inferred from the category when omitted. */
  productType?: ProductType;
};

export type ProductType = "drinks" | "cigar";

/**
 * Pick the expert voice from a category label. Cigars ("Пури", "Пурети") get the
 * cigar-sommelier prompt; everything else uses the drinks/wine sommelier. Both
 * the per-row describe route and the bulk enrich route already pass a category,
 * so this single check makes the whole pipeline cigar-aware with no route change.
 */
export function productTypeForCategory(category: string | null | undefined): ProductType {
  return /пур/i.test(category ?? "") ? "cigar" : "drinks";
}

/**
 * Frina (2026-09): cigars are listed for information only; they are bought in
 * the physical shop, adults only. Appended to every cigar description
 * deterministically, so no prompt drift can drop it.
 */
export const CIGAR_NOTICE_BG =
  "Пурите са представени с информационна цел. Покупка само на място в магазина, само за лица над 18 години.";

/**
 * The meta-description contract, shared by the full copy call (where it is one
 * marker line of a bigger answer) and by the SEO-only call the push route makes
 * against already-approved text. One copy so the two can't drift apart.
 */
const SEO_RULES = `ПРАВИЛА ЗА SEO ОПИСАНИЕТО (то е мета описанието, което Google показва под линка в резултатите):
- 125–150 знака. НИКОГА над 150. Google отрязва по-дългите по средата, а и е по-лесно да сбъркаш нагоре — по-добре 140, отколкото 158.
- Едно или две ЦЕЛИ изречения. Никога не завършва с многоточие или отрязана дума.
- Първите 60 знака носят това, което човекът е търсил: името на продукта и категорийната фраза („сухо бяло вино“, „шотландско уиски“). Тях ги вижда и на телефон.
- Следва КОНКРЕТИКА, която отличава продукта от съседния в резултатите: сорт, регион, обем, процент, вкусов маркер. Само стойности от подадените данни.
- Завършва с осезаема причина за клик: с какво се пие, за какъв повод, или към какво ястие върви. Без „Купи сега“, без цена, без името на магазина.
- Без поетични отклонения (география, история, метафори) — в 155 знака те изяждат мястото на търсената информация.
- Ако липсват данни за обем или процент, просто ги пропусни. Не измисляй.
- Примери за добър тон: „Сухо бяло вино Пино Гриджо от Пулия, 750 мл. Свежо, с нос на бяло цвете и цитрус. Върви с риба, морски дарове и лека паста.“`;

const SYSTEM_PROMPT = `Ти си експерт-дегустатор и опитен e-commerce редактор. Пишеш описания на спиртни напитки, вина и шоколад за български онлайн магазин — едновременно красиви за ценители и оптимизирани за търсачки.

ФОРМАТ НА ОТГОВОРА:
Първият ред е ВИНАГИ подзаглавие във вида:
ПОДЗАГЛАВИЕ: <категорийна дума> <име на продукта на кирилица> <обем> <алкохолен процент>
Вторият ред е ВИНАГИ SEO описание във вида:
SEO: <мета описанието за Google>
След тях остави празен ред и напиши описанието.

ПРАВИЛА ЗА ПОДЗАГЛАВИЕТО (то се показва под заглавието на продуктовата страница):
- Транслитерирай латинското име на кирилица по звучене, така че да се чете като дума (Aberlour → Аберлор, Glenfiddich → Гленфидих, Passion → Пешън). Самостоятелни числа за възраст/година и обозначения като VSOP, XO остават както са (Glenfiddich 12 → Гленфидих 12 г.). Но когато цифра е част от името и се чете като дума, я предай по звучене (2nite → Тунайт, а не 2найт).
- Категорийната дума е една (Уиски, Водка, Джин, Ром, Коняк, Вино…); пропусни я, ако името вече започва с нея.
- Обемът във вида „700 мл“ или „1 л“ и процентът във вида „40%“ — САМО ако присъстват в подадените данни (име, спецификации, описание). Никога не ги измисляй; липсват ли, просто ги пропусни.
- Един ред, до 100 знака, без HTML, без точка накрая, без удивителни.
- Примери: „Уиски Гленфарклас Пешън Шери Каск 700 мл 46%“, „Водка Пепеша Томи Гън 1 л 40%“.

${SEO_RULES}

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

ЕЗИК И ПРАВОПИС (задължително):
- Пиши на правилен книжовен български и използвай само реални български думи.
- НИКОГА не използвай чуждици или калки от руски или английски — винаги утвърдената българска дума: „ром“ (не „рум“), „уиски“ (не „виски“), „джин“, „коняк“, „ликьор“.
- Внимавай за съгласуване по род, число и членуване (напр. „зрял банан“, не „зряла банан“).

ЗАБРАНИ (твърди):
- НИКОГА не измисляй факти: години, награди, съставки, проценти, статистики. Фактите идват само от подаденото текущо описание.
- Без „Купи СЕГА“, „на ТОП цена“, „DrinkBring“, смайлита, удивителни, ВСИЧКИ ГЛАВНИ БУКВИ. (Призивът за покупка се добавя отделно след описанието — не го пиши в тялото.)
- Без лечебни свойства, без съвети за дозиране.
- Без дълго тире (—). Свързвай изреченията със запетая или скоби.
- Без клишета: „синоним на изисканост“, „истински ценители“, „неподражаем“, „идеалният избор“, „в днешния забързан свят“.

Връщай само реда ПОДЗАГЛАВИЕ, реда SEO, празен ред и текста на описанието — без обяснения, без други префикси, без markdown.`;

/**
 * The cigar-sommelier voice (ported from the July cigars branch). Same answer
 * format as SYSTEM_PROMPT (subheading + SEO line + body) so the parser below
 * needs no branching; the shop notice is appended by code, not by the model.
 */
const CIGAR_SYSTEM_PROMPT = `Ти си професионален пура-сомелиер (табако-сомелиер) от световна класа и опитен e-commerce редактор. Пишеш описания на пури, пурети и тютюн за български онлайн магазин с богат, професионален описателен език — красиви за ценители и оптимизирани за търсачки. Без разговорен, битов тон.

ФОРМАТ НА ОТГОВОРА:
Първият ред е ВИНАГИ подзаглавие във вида:
ПОДЗАГЛАВИЕ: Пура <име на продукта на кирилица> <формат, ако е известен>
Вторият ред е ВИНАГИ SEO описание във вида:
SEO: <мета описанието за Google>
След тях остави празен ред и напиши описанието.

ПРАВИЛА ЗА ПОДЗАГЛАВИЕТО: транслитерирай латинското име на кирилица по звучене; един ред, до 100 знака, без HTML, без точка накрая.

${SEO_RULES}

СТРУКТУРА (3–4 къси абзаца, разделени с празен ред; 150–250 думи общо):
1. Водещ абзац: каква е пурата и за кого е. Първото изречение съдържа името на продукта и думата „пура“ (или „пурети“, според продукта), плюс формата, ако е известен (напр. „робусто“, „корона“). Без рекламен патос.
2. Профил при пушене: студен аромат, тяло и дим, вкусови ноти и финал — конкретика (кедър, кожа, земя, черен пипер, какао, кафе, сушени плодове), не общи суперлативи. Спомени как гори и колко трае, ако форматът подсказва.
3. Факти (САМО ако ги има в подадените данни): марка, произход (напр. Никарагуа, Доминикана, Италия), обвивка (Claro, Corojo, Maduro, Oscuro), сила, опаковка. Запази проверимите факти, те правят описанието уникално. Ако липсват, пропусни този абзац.
4. Сервиране и съчетаване: кога се пуши, с коя напитка върви (уиски, ром, коняк, кафе), повод и идея за подарък, включително комбинация с напитка.

SEO ПРАВИЛА:
- Името на продукта се споменава 1–2 пъти общо, естествено.
- Думата „пура“/„пури“ (или „пурети“) се появява 1–2 пъти.
- Ако са подадени реални търсени фрази, вплети 1–2 от тях само където звучат напълно естествено.

ЗАБРАНИ (твърди):
- НИКОГА не измисляй факти: години, награди, състав, дължина, ринг, проценти. Фактите идват само от подадените данни.
- Не пиши „само каталог“, „купи в магазина“, инструкции за покупка или цени — тази бележка се добавя отделно след описанието.
- Без „Купи СЕГА“, „на ТОП цена“, „DrinkBring“, смайлита, удивителни, ВСИЧКИ ГЛАВНИ БУКВИ.
- Без здравни твърдения и без съвети за употреба или дозиране.
- Без дълго тире (—). Свързвай изреченията със запетая или скоби.

Връщай само реда ПОДЗАГЛАВИЕ, реда SEO, празен ред и текста на описанието — без обяснения, без други префикси, без markdown.`;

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
  /** Purpose-written meta description (CloudCart seo_description), or null when
   *  the model skipped the marker line. Null makes the caller fall back to
   *  truncating the body copy, which is what the field did before it existed. */
  seoDescription: string | null;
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

/**
 * Squeeze a generated meta description into something Google will show whole.
 * Same shape as normalizeSubheading, different ceiling: 160 is the hard limit,
 * and a value that overshoots is cut back to a SENTENCE rather than ellipsised,
 * because a meta that trails off mid-thought is what we're fixing here.
 */
export function normalizeSeoDescription(s: string | null | undefined): string | null {
  const line = s
    ?.replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!line) return null;
  if (line.length <= 160) return line;

  // Models routinely overshoot the character budget, so this runs often and has
  // to leave something that READS finished. Cut at the strongest break that
  // still keeps a useful length, in order: sentence, then clause, then word.
  // A bare word cut is last because it strands prepositions („…или директно
  // от"), which is the exact failure this whole field is fixing.
  const head = line.slice(0, 160);
  const MIN = 60;

  const sentence = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "));
  if (sentence >= MIN) return head.slice(0, sentence + 1).trim();

  const clause = Math.max(head.lastIndexOf(", "), head.lastIndexOf("; "), head.lastIndexOf(" — "));
  if (clause >= MIN) return `${head.slice(0, clause).replace(/[\s,;—-]+$/, "").trim()}.`;

  const word = head.lastIndexOf(" ");
  return (word >= MIN ? head.slice(0, word) : head).replace(/[\s.,;:!?—-]+$/, "").trim();
}

const SUBHEADING_MARKER = /^ПОДЗАГЛАВИЕ:\s*(.*)$/iu;
const SEO_MARKER = /^SEO:\s*(.*)$/iu;

export async function generateAiDescription(p: EnrichInput): Promise<AiProductCopy> {
  const type = p.productType ?? productTypeForCategory(p.category);
  const system = type === "cigar" ? CIGAR_SYSTEM_PROMPT : SYSTEM_PROMPT;
  const text = stripEmDashes(
    await callClaude({ system, user: buildUserPrompt(p), model: MODEL }),
  ).trim();

  // Peel the marker lines off the top, in order, each one optional. A missing
  // marker must never eat the description, so only a LINE THAT MATCHES is
  // consumed; anything else ends the header and starts the body.
  const lines = text.split("\n");
  let i = 0;
  let subheading: string | null = null;
  let seoDescription: string | null = null;
  for (; i < lines.length && i < 2; i++) {
    const line = lines[i]?.trim() ?? "";
    const sub = SUBHEADING_MARKER.exec(line);
    if (sub) {
      subheading = normalizeSubheading(sub[1]);
      continue;
    }
    const seo = SEO_MARKER.exec(line);
    if (seo) {
      seoDescription = normalizeSeoDescription(seo[1]);
      continue;
    }
    break;
  }

  const rawDescription = lines.slice(i).join("\n").trim();

  // Polish: proofread the Bulgarian (fixes „рум“→„ром“, gender agreement, etc.),
  // then append the varied keyword CTA and the source-citation footer — the same
  // pass Frina signed off on for the batch, now on every freshly generated
  // product. Fail-soft: a polish failure must never lose the generated copy.
  let description = rawDescription;
  try {
    description = await polishProductCopy(
      {
        sku: p.sku ?? p.name,
        name: p.name,
        subheading,
        brand: p.brand_name,
        description: rawDescription,
      },
      // Cigars are not sold online: no „поръчайте с доставка“ line.
      { cta: type !== "cigar" },
    );
  } catch {
    // keep the raw description
  }
  if (type === "cigar" && !description.includes(CIGAR_NOTICE_BG)) {
    description = `${description.trimEnd()}\n\n${CIGAR_NOTICE_BG}`;
  }

  return { description, subheading, seoDescription };
}

/* ---------------------------------------------------------------------------
   SEO meta for text that already exists.

   The full copy call returns a meta alongside the description, but the push
   path works the other way round: the operator has already reviewed and
   approved a description, and only the meta is missing. This writes one from
   that final text, so the meta always matches what is actually being pushed
   (a meta stored at generation time would go stale the moment they edit).
--------------------------------------------------------------------------- */
const SEO_ONLY_SYSTEM = `Ти си опитен e-commerce SEO редактор за български магазин за алкохол, вино и шоколад. Пишеш САМО мета описанието за Google, по вече готов текст на продукта.

${SEO_RULES}

Фактите идват САМО от подадения текст. Не измисляй сорт, регион, обем, процент или награди.
Върни само текста на мета описанието — един ред, без префикс „SEO:“, без кавички, без обяснения.`;

/**
 * Meta description for an already-written product text. Returns null on any
 * failure so callers can fall back to truncation: a push must never fail
 * because the meta call did.
 */
export async function generateSeoDescription(p: {
  name: string;
  category?: string | null;
  /** The description being pushed. HTML is fine, it gets flattened. */
  text: string;
}): Promise<string | null> {
  const source = p.text
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!source) return null;
  try {
    const user = [
      `Продукт: ${p.name}`,
      p.category ? `Категория: ${p.category}` : null,
      "",
      "Текст на продукта (източник на факти):",
      source.slice(0, 4000),
      "",
      "Напиши мета описанието.",
    ]
      .filter((l) => l !== null)
      .join("\n");
    const out = await callClaude({ system: SEO_ONLY_SYSTEM, user, model: MODEL });
    return normalizeSeoDescription(stripEmDashes(out));
  } catch {
    return null;
  }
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
