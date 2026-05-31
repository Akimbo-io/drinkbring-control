/**
 * AI catalog enrichment: ask Claude to rewrite a product's scraped marketing
 * blurb as an expert dégustation-quality Bulgarian description.
 *
 * Used by /api/catalog/enrich. The prompt is intentionally specific about
 * tone — Frina's complaint about the existing scraped copy is that it reads
 * like "buy now!" SEO spam.
 */

const MODEL = "claude-sonnet-4-6";
const ANTHROPIC_VERSION = "2023-06-01";

export type EnrichInput = {
  name: string;
  category: string | null;
  brand_name: string | null;
  original_description: string | null;
};

const SYSTEM_PROMPT = `Ти си експерт-дегустатор, който пише кратки, точни и стилни описания на спиртни напитки за уебсайт на български. Пишеш за хора, които вече разбират от алкохол — без клишета и без маркетингов жаргон.

Стилови правила:
- 60–120 думи общо.
- 2 къси абзаца, разделени с празен ред.
- Първи абзац: характер на напитката — ароматни ноти и вкусов профил (нос, небце, финал), без да изброяваш техническата терминология ако не е уместна за категорията.
- Втори абзац: контекст на ползване (как се сервира, с какво се комбинира на масата). Ако подходящо, ситуация — не "купи сега".
- Никога не използвай: "Купи СЕГА", "на ТОП цена", "DrinkBring.com", смайлита, удивителни, поименни обещания за здраве, мерни единици по два пъти.
- Не повтаряй името на продукта в текста.
- Не давай съвети за лечебни свойства или дозиране.
- Пиши на красив български. Глаголи в сегашно време.

Връщай само текста на описанието — без обяснения, без префикси, без markdown.`;

function buildUserPrompt(p: EnrichInput): string {
  const lines = [
    `Продукт: ${p.name}`,
    p.brand_name ? `Бранд: ${p.brand_name}` : null,
    p.category ? `Категория: ${p.category}` : null,
    "",
    "Текущо описание (рекламно, нуждае се от пренаписване):",
    p.original_description?.trim() || "(няма)",
    "",
    "Напиши ново описание според правилата.",
  ];
  return lines.filter((l) => l !== null).join("\n");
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
      max_tokens: 600,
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
