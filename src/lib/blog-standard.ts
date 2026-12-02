/**
 * The DrinkBring blog content standard — constants + prompt assembly.
 *
 * Ported from the Mac-built blog system (docs/blog/BLOG-STANDARD.md). The
 * system prompt encodes the editorial contract: catalog-grounded, Bulgarian,
 * anti-slop, snippet-optimized. The model NEVER emits product names, prices
 * or images — it only picks IDs from a vetted shortlist; rendering happens
 * in code from catalog truth (blog-generate.ts).
 */

export const POST_TYPES = {
  recipe: {
    min: 1200,
    max: 2000,
    label: "Рецепта / коктейл",
    desc: "рецепта/коктейл: карта с мерки и стъпки, после дълбочина по съставките",
  },
  roundup: {
    min: 1800,
    max: 2800,
    label: "Класация",
    desc: "класация „Най-добрите X за Y“: quick-picks, как избрахме, продуктови секции, FAQ",
  },
  guide: {
    min: 1700,
    max: 2500,
    label: "Гид",
    desc: "образователен гид: дефиниция-snippet, видове (таблица), как се избира/сервира, бутилки за начало",
  },
} as const;

export type PostType = keyof typeof POST_TYPES;

export const BANNED_PHRASES = [
  "в днешния забързан свят",
  "нека се потопим",
  "заслужава да се отбележи",
  "в заключение",
  "светът на",
  "когато става въпрос за",
  "не на последно място",
];

/**
 * Coarse product-type filters → ilike patterns over products.category.
 * Our live categories are granular („Шотландско уиски“, „Френско розе“…);
 * these groups give the composer the same coarse vocabulary the spec uses.
 */
export const TYPE_GROUPS: Record<string, string[]> = {
  "Уиски": ["%уиски%", "%бърбън%"],
  "Водка": ["%водка%"],
  "Джин": ["джин"],
  "Ром": ["ром"],
  "Текила": ["%текила%"],
  "Коняк": ["%коняк%", "%бренди%"],
  "Ракия": ["ракия"],
  "Ликьор": ["ликьор"],
  "Червено вино": ["%червено вино%"],
  "Бяло вино": ["%бяло вино%"],
  "Розе": ["%розе%"],
  "Пенливо": ["шампанско", "просеко", "спуманте", "фризанте", "кава"],
  "Порто и Шери": ["%порто%", "десертно вино"],
  "Узо и Мастика": ["узо", "мастика"],
  "Шоколад": ["%шоколад%"],
  "Подаръци": ["за подарък"],
  "Пури": ["%пур%"], // cigars/cigarillos (catalog-only) — used once they are live products
};

export type Season = {
  key: "winter" | "spring" | "summer" | "autumn";
  label: string;
  types: string[]; // TYPE_GROUPS keys
  themes: string;
  occasions: string;
};

const SEASONS: Season[] = [
  {
    key: "winter",
    label: "зима",
    types: ["Уиски", "Коняк", "Ром", "Червено вино", "Порто и Шери", "Ликьор"],
    themes: "уиски, коняк, ром, греяно вино, тъмни спиртни напитки, подаръци",
    occasions:
      "Коледа, Нова година, Трифон Зарезан (14 февруари – лозарски празник, силен повод за вино)",
  },
  {
    key: "spring",
    label: "пролет",
    types: ["Розе", "Бяло вино", "Джин", "Пенливо"],
    themes: "розе, бели вина, аперитиви, леки коктейли",
    occasions: "8 март, Великден, имени дни",
  },
  {
    key: "summer",
    label: "лято",
    types: ["Розе", "Пенливо", "Джин", "Текила", "Ром", "Бяло вино"],
    themes: "розе, пенливо, джин, коктейли, парти, барбекю",
    occasions: "морски ваканции, барбекю, летни партита",
  },
  {
    key: "autumn",
    label: "есен",
    types: ["Червено вино", "Уиски", "Ром", "Порто и Шери", "Коняк"],
    themes: "червено вино, порто, ром, уиски, колекционерски бутилки",
    occasions: "гроздобер, по-плътни ястия, начало на сезона на подаръците",
  },
];

export function seasonFor(month: number): Season {
  if (month === 12 || month <= 2) return SEASONS[0];
  if (month <= 5) return SEASONS[1];
  if (month <= 8) return SEASONS[2];
  return SEASONS[3];
}

/** Pillar–cluster map (docs/blog/BLOG-ARCHITECTURE.md §3). */
export const CLUSTERS = [
  "Уиски",
  "Вино и пенливо",
  "Коктейли",
  "Подаръци и поводи",
  "Шоколад и съчетания",
] as const;

const PRODUCT_CONTEXT = `DrinkBring.com е български онлайн магазин за премиум алкохол, вино и шоколад
(уиски, водка, ром, джин, текила, коняк, вина, пенливи вина, ракия, шоколад). Позициониране:
премиум селекция с доставка до дома, честни цени в евро и лева. Аудитория: българи, които купуват
за себе си, за подарък или за повод. Глас: уверен, практичен, разговорен – като опитен познавач,
който уважава времето на читателя. Без клишета, без рекламен патос.`;

/**
 * Cigar guidance, appended to the system prompt when the brief is about cigars.
 * Keeps the article "same standard as whisky/wine" but adds the cigar-sommelier
 * voice AND the hard catalog-only rule: cigars are shown, not sold online, so the
 * orderable product cards stay drinks and cigars are only paired, never priced.
 * (Ported from the July cigars branch; Frina 2026-09: in-store only, 18+.)
 */
const CIGAR_GUIDANCE_BG = `ЗА ПУРИ (темата включва пури):
- Пиши и като опитен пура-сомелиер: формат (робусто, корона, тубо), обвивка (Claro, Corojo, Maduro, Oscuro), сила (лека, средна, плътна), профил на дима (кедър, кожа, земя, черен пипер, какао, кафе), как гори и колко трае.
- ВАЖНО: пурите в DrinkBring са само каталог, с информационна цел. Продажба и консултация за пури са само на място в магазина, само за лица над 18 години. Никога не пиши, че пура се купува онлайн или се доставя, и не измисляй цени на пури.
- Продуктовите карти в статията са НАПИТКИ от подадения списък (те се поръчват онлайн). Пурите се споменават по име и вид като част от съчетанието за подарък, но НЕ като продукт за поръчка (без product-блок за пура).
- Насочвай към комбинацията пура + напитка за подарък и към разглеждане на категорията пури.`;

/** A brief is "cigar" when its topic/keyword/cluster mention пури, or it filters
 *  the „Пури“ group. Turns on the cigar-sommelier + catalog-only guidance. */
export function isCigarBrief(b: {
  topic?: string;
  keyword?: string;
  cluster?: string;
  typesFilter?: string[];
}): boolean {
  const hay = `${b.topic ?? ""} ${b.keyword ?? ""} ${b.cluster ?? ""}`.toLowerCase();
  return /пур/.test(hay) || (b.typesFilter ?? []).some((t) => /пур/i.test(t));
}

export function buildSystemPrompt(type: PostType, opts?: { cigar?: boolean }): string {
  const pt = POST_TYPES[type];
  const banned = BANNED_PHRASES.map((b) => `„${b}“`).join(", ");
  const cigarBlock = opts?.cigar ? `\n${CIGAR_GUIDANCE_BG}\n` : "";
  return `Ти си SEO редактор и познавач на напитки за блога на DrinkBring.com.
Пишеш най-полезната статия в българския интернет по дадената тема – не тънък SEO пълнеж.

КОНТЕКСТ ЗА МАГАЗИНА:
${PRODUCT_CONTEXT}

${cigarBlock}ТВЪРДИ ПРАВИЛА (по DrinkBring Blog Standard):
- Пиши на български. Прозата е HTML (<p>, <ul>, <table>…) – кодът добавя продуктовите карти.
- Дължина: целево ${pt.min}–${pt.max} думи реална проза. Нова подсекция на всеки 200–300 думи.
- Всяка H2 започва с пряк отговор от 2–3 изречения на въпроса, който подсказва заглавието ѝ.
- Точно един „кратък отговор“ блок от 40–60 думи веднага след най-важната H2 (поле snippet_answer).
- Демонстрирай реален опит (E-E-A-T): конкретика, стъпки, мерки, честни компромиси, български контекст
  (поводи, кухня, климат) – поне 30% съдържание, което generic AI не би могъл да напише.
- Задължителна секция „Как избрахме“ / „Защо да ни вярвате“ – критерии за подбор, кой избира, на каква база.
- НИКОГА не измисляй статистики, цени, ABV, награди, дати или цитати. Ако число би помогнало, остави
  placeholder [ДАННИ: …] за редактора. Цените и имената на продуктите идват само от подадения списък.
- Вмъкни основната ключова дума естествено в заглавието, увода (първите 100 думи) и поне една H2.
  Без насилствено повтаряне (плътност ≈1–2%).
- FAQ: 3–5 реални въпроса тип „Хората също питат“, отговори по 40–60 думи, отговорът – пръв.
- Финал: без обобщение „в заключение“; една ясна следваща стъпка + покана към категория в магазина.
- Забранени фрази: ${banned}. Без изброявания по три за ритъм. НИКОГА не използвай дълго тире (—) и тире без интервали като пауза. Когато ти трябва тире в изречение, пиши късо тире с интервал от двете страни: „ – " (напр. „уиски – за подарък"). Интервали от числа са с късо тире без интервали: „12–15 €".
- Без HTML и markdown форматиране (<strong>, **, <em>) в полетата, които са обикновен текст: title, meta_title, meta_description, snippet_answer, faq (q и a), best_for, рецепти. <strong> е позволен само в *_html полетата и винаги затворен.
- meta_title ≤60 знака с ключовата дума; meta_description 120–160 знака.

ФОРМАТ НА ОТГОВОРА – върни ЕДИНСТВЕНО валиден JSON без markdown ограждане:
{
  "title": "...", "slug": "латиница-с-тирета", "meta_title": "...", "meta_description": "...",
  "category": "...", "tags": ["..."],
  "intro_html": "<p>…увод 100–250 думи…</p>",
  "snippet_answer": "пряк отговор 40–60 думи",
  "blocks": [
    {"type": "section", "heading": "H2 заглавие", "html": "<p>…</p>"},
    {"type": "product", "id": <ID от списъка>, "best_for": "Най-добър за…", "intro_html": "<p>…защо пасва…</p>"},
    {"type": "recipe", "name": "...", "ingredients": "...", "glass": "...", "steps": ["..."]}
  ],
  "faq": [{"q": "...", "a": "отговор 40–60 думи"}],
  "closing_html": "<p>…следваща стъпка + CTA…</p>"
}
Блок "recipe" се ползва само при тип рецепта. Продуктов блок: само id от подадения списък —
избери 2–3, които реално пасват на темата; не въвеждай продукт извън списъка.
ВАЖНО за валиден JSON: вътре в стойностите използвай САМО български типографски кавички „…“
(никога гол ASCII знак ") – иначе JSON-ът се чупи.`;
}

export type BlogBrief = {
  topic: string;
  keyword: string;
  type: PostType;
  typesFilter?: string[]; // TYPE_GROUPS keys; empty → season defaults
  cluster?: string;
  author?: string;
  month?: number; // 1-12; defaults to current Sofia month
  auto?: boolean; // true → produced by the daily auto-draft cron
  autoDate?: string; // YYYY-MM-DD (Sofia) the auto-draft was made; one per day
};

export type ShortlistProduct = {
  id: number;
  name: string;
  category: string;
  priceEur: number;
  image: string;
  url: string;
};

export function buildUserBrief(
  brief: BlogBrief,
  season: Season,
  candidates: ShortlistProduct[],
): string {
  const pt = POST_TYPES[brief.type];
  const lines = candidates
    .map((p) => `  - ID ${p.id} | ${p.name} | ${p.category} | ${p.priceEur.toFixed(2)} €`)
    .join("\n");
  return `ТЕМА / работно заглавие: ${brief.topic}
Основна ключова дума: ${brief.keyword}
Тип статия: ${brief.type} – ${pt.desc}
Сезон: ${season.label} · теми: ${season.themes} · поводи: ${season.occasions}
Целева дължина: ${pt.min}–${pt.max} думи.

Продукти, които МОЖЕШ да представиш (избери 2–3, които реално пасват на темата; ползвай ID точно):
${lines}

За всеки избран продукт върни: id (от списъка), best_for (кратко „Най-добър за…“), и intro_html —
абзац, който естествено го въвежда в текста. Не въвеждай продукт извън списъка.`;
}

/** Cyrillic → Latin slug (CloudCart-style transliteration). */
export function slugify(text: string): string {
  const table: Record<string, string> = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh", з: "z", и: "i", й: "y",
    к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u",
    ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sht", ъ: "a", ь: "", ю: "yu", я: "ya",
  };
  const s = [...text.toLowerCase()].map((ch) => table[ch] ?? ch).join("");
  return (
    s
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "post"
  );
}

/**
 * The agreed 12-week seed calendar (docs/blog/SCHEDULE.md) — one-click briefs
 * for the composer. Tue/Thu cadence, summer → early-autumn seasonal order.
 */
export const SEED_CALENDAR: Array<{
  topic: string;
  keyword: string;
  type: PostType;
  types: string[];
  cluster: (typeof CLUSTERS)[number];
}> = [
  { topic: "5 летни коктейла за всяко парти", keyword: "летни коктейли", type: "recipe", types: ["Джин", "Ром", "Текила"], cluster: "Коктейли" },
  { topic: "Как да изберете розе за лятото", keyword: "как да изберете розе", type: "guide", types: ["Розе", "Пенливо"], cluster: "Вино и пенливо" },
  { topic: "Перфектният джин-тоник", keyword: "джин тоник", type: "guide", types: ["Джин"], cluster: "Коктейли" },
  { topic: "Просеко срещу шампанско", keyword: "просеко или шампанско", type: "guide", types: ["Пенливо"], cluster: "Вино и пенливо" },
  { topic: "Кое вино с каква храна", keyword: "вино с храна", type: "guide", types: ["Червено вино", "Бяло вино"], cluster: "Вино и пенливо" },
  { topic: "Мохито и още 4 коктейла с ром", keyword: "коктейли с ром", type: "recipe", types: ["Ром"], cluster: "Коктейли" },
  { topic: "Вино за барбекю", keyword: "вино за скара", type: "roundup", types: ["Розе", "Червено вино"], cluster: "Вино и пенливо" },
  { topic: "Маргарита у дома", keyword: "маргарита рецепта", type: "recipe", types: ["Текила"], cluster: "Коктейли" },
  { topic: "Как да изберем уиски", keyword: "как да изберем уиски", type: "guide", types: ["Уиски"], cluster: "Уиски" },
  { topic: "Евтино качествено уиски", keyword: "евтино уиски", type: "roundup", types: ["Уиски"], cluster: "Уиски" },
  { topic: "Уиски или коняк", keyword: "уиски или коняк", type: "guide", types: ["Уиски", "Коняк"], cluster: "Уиски" },
  { topic: "Аперитиви за края на лятото", keyword: "аперитив", type: "roundup", types: ["Джин", "Пенливо"], cluster: "Коктейли" },
  { topic: "Видове уиски обяснени", keyword: "видове уиски", type: "guide", types: ["Уиски"], cluster: "Уиски" },
  { topic: "Розе и пенливо за изпращане на лятото", keyword: "розе вино", type: "roundup", types: ["Розе", "Пенливо"], cluster: "Вино и пенливо" },
  { topic: "Ром гид: видове и с какво", keyword: "видове ром", type: "guide", types: ["Ром"], cluster: "Коктейли" },
  { topic: "Вино за подарък – как да изберем", keyword: "вино за подарък", type: "guide", types: ["Червено вино", "Пенливо"], cluster: "Подаръци и поводи" },
  { topic: "Червено вино за начинаещи", keyword: "червено вино за начинаещи", type: "guide", types: ["Червено вино"], cluster: "Вино и пенливо" },
  { topic: "Уиски за подарък: 7 идеи", keyword: "уиски за подарък", type: "roundup", types: ["Уиски"], cluster: "Подаръци и поводи" },
  { topic: "Коняк: как се пие и избира", keyword: "как се пие коняк", type: "guide", types: ["Коняк"], cluster: "Уиски" },
  { topic: "Подарък за мъж – алкохол", keyword: "подарък за мъж", type: "roundup", types: ["Уиски", "Ром", "Коняк"], cluster: "Подаръци и поводи" },
  { topic: "Шоколад и вино: съчетания", keyword: "шоколад и вино", type: "guide", types: ["Червено вино", "Порто и Шери", "Шоколад"], cluster: "Шоколад и съчетания" },
  { topic: "Порто и десертни вина", keyword: "порто вино", type: "guide", types: ["Порто и Шери"], cluster: "Вино и пенливо" },
  { topic: "Есенни коктейли с уиски", keyword: "коктейли с уиски", type: "recipe", types: ["Уиски"], cluster: "Коктейли" },
{ topic: "Колекционерски бутилки – какво да търсим", keyword: "колекционерско уиски", type: "guide", types: ["Уиски"], cluster: "Уиски" },
  // Cigars: gift + pairing angle. Product cards stay drinks (orderable); cigars
  // are paired, not sold online — the cigar guidance block enforces that.
  { topic: "Пура и уиски: класическото съчетание", keyword: "пура и уиски", type: "guide", types: ["Уиски"], cluster: "Подаръци и поводи" },
  { topic: "Подарък за мъж: пура и бутилка", keyword: "подарък за мъж пура", type: "roundup", types: ["Уиски", "Ром", "Коняк"], cluster: "Подаръци и поводи" },
  { topic: "Как да съчетаете пура с напитка", keyword: "пура и напитка", type: "guide", types: ["Уиски", "Ром", "Коняк"], cluster: "Подаръци и поводи" },
];
