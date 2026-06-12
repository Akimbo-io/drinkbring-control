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
 */
import { autocomplete } from "@/lib/blog-keywords";

const MODEL = "claude-sonnet-4-6";
const ANTHROPIC_VERSION = "2023-06-01";

export type EnrichInput = {
  name: string;
  category: string | null;
  brand_name: string | null;
  original_description: string | null;
  /** Real search phrases to weave in (optional, best-effort). */
  keywords?: string[];
};

const SYSTEM_PROMPT = `Ти си експерт-дегустатор и опитен e-commerce редактор. Пишеш описания на спиртни напитки, вина и шоколад за български онлайн магазин — едновременно красиви за ценители и оптимизирани за търсачки.

СТРУКТУРА (3–4 къси абзаца, разделени с празен ред; 150–250 думи общо):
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
- Без клишета: „синоним на изисканост“, „истински ценители“, „неподражаем“, „идеалният избор“, „в днешния забързан свят“.

Връщай само текста на описанието — без обяснения, без префикси, без markdown.`;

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
    "Напиши новото описание според структурата и правилата.",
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

export async function generateAiDescription(p: EnrichInput): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 1200,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: buildUserPrompt(p) }],
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Anthropic HTTP ${res.status}: ${body.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    content?: { type: string; text?: string }[];
  };
  const text = data.content
    ?.filter((b) => b.type === "text")
    .map((b) => b.text ?? "")
    .join("")
    .trim();
  if (!text) throw new Error("Anthropic returned empty content");
  return text;
}
