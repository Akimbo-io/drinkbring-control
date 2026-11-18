/**
 * AI social-caption writer: turn a product into a ready-to-post caption for a
 * specific platform, in DrinkBring's premium-but-human Bulgarian voice.
 *
 * Powers the "Напиши с AI" button in the video composer. Unlike catalog
 * enrichment (long, SEO-shaped product pages), social captions are short, hook-
 * first, platform-native, and alcohol-compliant. Per-platform format guidance
 * below is distilled from 2026 best-practice research:
 *   - Instagram (Reels): hook in the first ~80 chars, ~125–150 chars body,
 *     3–5 relevant hashtags (IG capped at 5 since Dec 2025), CTA toward
 *     saves/shares.
 *   - Facebook: short (~60–100 chars), conversational, 0–1 hashtag, a question
 *     to spark comments.
 *   - TikTok: punchy (~60–120 chars), hook in first 80, casual, 3–5 hashtags
 *     (one broad, one mid, one or two niche).
 * Hashtags are grounded in real Bulgarian search phrases via the same
 * autocomplete miner the catalog enrichment uses.
 */
import { callClaude } from "@/lib/anthropic";
import { mineProductKeywords } from "@/lib/ai-enrichment";
import { eur } from "@/lib/format";
import { stripEmDashes } from "@/lib/sanitize";

export type SocialChannel = "instagram" | "facebook" | "tiktok";

export const CAPTION_CHANNELS: SocialChannel[] = [
  "instagram",
  "facebook",
  "tiktok",
];

export type CaptionProduct = {
  name: string;
  category?: string | null;
  brand_name?: string | null;
  price?: number | null;
  currency?: string | null;
  description?: string | null;
};

const CHANNEL_LABEL: Record<SocialChannel, string> = {
  instagram: "Instagram (Reel)",
  facebook: "Facebook",
  tiktok: "TikTok",
};

const PLATFORM_GUIDE: Record<SocialChannel, string> = {
  instagram: `Instagram Reel. Основен текст ~125–150 знака. Куката е в първите ~80 знака (преди „… още“). 1–3 уместни емоджи, на място, не разпилени. Завърши с 3–5 точни хаштага на нов ред (бранд + категория + 1–2 нишови). Лек призив към запазване/споделяне („Запази за подарък“, „Прати на човека, който обича X“).`,
  facebook: `Facebook. Късо и разговорно, ~60–100 знака. Най-много 1 емоджи. 0–1 хаштаг. Завърши с въпрос, който кани коментар.`,
  tiktok: `TikTok. Закачливо и късо, ~60–120 знака. Кука в първите 80 знака, разговорен тон. 1–2 емоджи. 3–5 хаштага (1 широк, 1 среден, 1–2 нишови).`,
};

const SYSTEM_PREFIX = `Ти си социален копирайтър за DrinkBring — български онлайн магазин за качествени спиртни напитки, вино и шоколад. Пишеш текст за пост към ВИДЕО на конкретен продукт.

ТОН:
- Премиум, но човешки и достъпен. Обръщение на „ти“.
- Първият ред е кука, която спира скролването. После кратък текст. Накрая лек призив.
- Без рекламен спам: без „Купи СЕГА“, без „на ТОП цена“, без ВСИЧКИ ГЛАВНИ БУКВИ, без излишни удивителни.
- Без дълго тире (—). Свързвай със запетая или скоби.

ОТГОВОРНА КОМУНИКАЦИЯ ЗА АЛКОХОЛ (задължително):
- Без насърчаване на прекомерна или състезателна употреба.
- Без здравни обещания и без внушение, че алкохолът носи успех, смелост или привлекателност.
- Не се обръщай към непълнолетни и не използвай детски/ученически образи.
- Завърши с кратко напомняне за отговорна консумация. Използвай „Консумирай отговорно“ — НЕ „Пий отговорно“ (продаваме и вино, и шоколад, не всичко се „пие“). Може да е закачливо и в тона на поста, стига да остане ясно; по избор добави „18+“. Пропусни го само ако каналът иска много кратък текст.`;

const SYSTEM_SUFFIX = `Връщай САМО текста на поста — готов за публикуване, с емоджи и хаштагове там, където са уместни за платформата. Без обяснения, без кавички около текста, без markdown.`;

function buildSystem(channel: SocialChannel): string {
  return `${SYSTEM_PREFIX}

ФОРМАТ ЗА ТОЗИ КАНАЛ:
${PLATFORM_GUIDE[channel]}

${SYSTEM_SUFFIX}`;
}

function buildUserPrompt(
  p: CaptionProduct,
  channel: SocialChannel,
  keywords: string[],
): string {
  const lines = [
    `Продукт: ${p.name}`,
    p.brand_name ? `Бранд: ${p.brand_name}` : null,
    p.category ? `Категория: ${p.category}` : null,
    p.price != null ? `Цена: ${eur(p.price)}` : null,
    p.description?.trim()
      ? `Кратко описание (за вдъхновение, не цитирай дословно):\n${p.description.trim()}`
      : null,
    keywords.length
      ? `Реални търсени фрази (използвай 1–3 като хаштагове само ако пасват естествено): ${keywords.join(" · ")}`
      : null,
    "",
    `Канал: ${CHANNEL_LABEL[channel]}`,
    "",
    "Напиши текста на поста за това видео.",
  ];
  return lines.filter((l) => l !== null).join("\n");
}

export async function generateSocialCaption(input: {
  channel: SocialChannel;
  product: CaptionProduct;
}): Promise<string> {
  // Best-effort real-search-phrase mining for grounded hashtags (fail-soft).
  const keywords = await mineProductKeywords(
    input.product.name,
    input.product.brand_name ?? null,
    input.product.category ?? null,
  );
  const caption = await callClaude({
    system: buildSystem(input.channel),
    user: buildUserPrompt(input.product, input.channel, keywords),
    maxTokens: 600,
  });
  return stripEmDashes(caption);
}
