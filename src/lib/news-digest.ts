/**
 * Новинарски дайджест — core logic.
 * Ported from the Apps Script kit (~/drinkbring-agents/news-digest) into the dashboard.
 *
 * Pulls fresh news per topic from Google News RSS, then has Claude write a short
 * Bulgarian digest. Sending is handled by the API route (Resend), not here.
 */

export type Topic = {
  label: string;
  query: string;
  hl?: string;
  gl?: string;
  ceid?: string;
};

export type NewsItem = {
  title: string;
  link: string;
  source: string;
  date: string;
};

export type Digest = {
  subject: string;
  html: string;
  telegram: string;
};

const MODEL = process.env.DIGEST_MODEL || "claude-opus-4-8";
const MAX_PER_TOPIC = 6;
const NEWS_LOOKBACK_HOURS = 336; // loose 14d safety cap; real recency is the when:Nd in each query
const NEWS_HL = "bg";
const NEWS_GL = "BG";
const NEWS_CEID = "BG:bg";

// Each query ends with when:Nd — Google News recency operator (last N days), so the feed is
// fresh news, not relevance-ranked back catalogue. Sparse topics (fairs, BG market) use 14d.
// AI / martech / international fairs use EN/US locale for richer coverage; the digest itself is
// always written in Bulgarian by Claude regardless of source language.
export const TOPICS: Topic[] = [
  {
    label: "AI за маркетинг и реклама",
    query: "AI artificial intelligence marketing advertising tools launch when:7d",
    hl: "en",
    gl: "US",
    ceid: "US:en",
  },
  {
    label: "Технологии и маркетинг на вино и спиртни напитки",
    query: "wine spirits drinks marketing technology ecommerce DTC trends when:7d",
    hl: "en",
    gl: "US",
    ceid: "US:en",
  },
  {
    label: "Изложения и панаири (вино и напитки)",
    query: "wine spirits drinks trade fair exhibition expo 2026 Europe when:14d",
    hl: "en",
    gl: "US",
    ceid: "US:en",
  },
  {
    label: "Пазар и конкуренти (България)",
    query: "алкохол напитки България when:14d",
  },
];

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";

function tagText(block: string, name: string): string {
  const m = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i"));
  if (!m) return "";
  return m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim();
}

async function fetchNews(topic: Topic): Promise<NewsItem[]> {
  const hl = topic.hl || NEWS_HL;
  const gl = topic.gl || NEWS_GL;
  const ceid = topic.ceid || NEWS_CEID;
  const url =
    "https://news.google.com/rss/search?q=" +
    encodeURIComponent(topic.query) +
    `&hl=${hl}&gl=${gl}&ceid=${ceid}`;

  const resp = await fetch(url, { cache: "no-store" });
  if (!resp.ok) return [];
  const xml = await resp.text();

  const blocks = xml.split(/<item>/).slice(1).map((s) => s.split("</item>")[0]);
  const out: NewsItem[] = [];
  const cutoff = Date.now() - NEWS_LOOKBACK_HOURS * 3600 * 1000;

  for (const block of blocks) {
    if (out.length >= MAX_PER_TOPIC) break;
    const pub = tagText(block, "pubDate");
    const ts = pub ? Date.parse(pub) : 0;
    if (ts && ts < cutoff) continue;
    out.push({
      title: tagText(block, "title"),
      link: tagText(block, "link"),
      source: tagText(block, "source"),
      date: pub,
    });
  }
  return out;
}

const SYSTEM_PROMPT =
  "Ти си редактор на кратък ежедневен брифинг за маркетинг мениджъра на българска фирма за вино и спиртни напитки (DrinkBring). " +
  "Темите покриват: водещи промени в AI за маркетинг, технологии и маркетинг в сектора на напитките, изложения и панаири за посещение, и движения на пазара и конкурентите. " +
  "От подадените заглавия по теми избери само наистина важните (2-4 на тема) и напиши по едно ясно изречение на български за всяко, с източника. " +
  "Пиши на естествен говорим български, без жаргон и без англицизми, където има българска дума. " +
  "За изложения и панаири задължително посочи датите и мястото, ако се срещат в заглавието, и подреди по близост във времето. " +
  "Където е уместно, добави една кратка практическа препоръка какво значи новината за DrinkBring. " +
  "Подреди по теми. Не измисляй нищо, ползвай само подадените заглавия и връзки. Ако дадена тема няма стойностни новини, пропусни я. " +
  "Не използвай емоджи и тирета; ползвай запетаи, скоби или двоеточия. " +
  '"html" е чист HTML за имейл (заглавия на теми <h3>, всяка новина с <a href> към връзката). ' +
  '"telegram" е по-кратка версия за Telegram с <b> за темите и <a href> за връзките. ' +
  '"subject" е тема на имейла на български с днешна дата.';

const SCHEMA = {
  type: "object",
  properties: {
    subject: { type: "string" },
    html: { type: "string" },
    telegram: { type: "string" },
  },
  required: ["subject", "html", "telegram"],
  additionalProperties: false,
};

async function buildDigest(byTopic: { topic: string; items: NewsItem[] }[]): Promise<Digest> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("Липсва ANTHROPIC_API_KEY.");

  const payload = {
    model: MODEL,
    max_tokens: 8000,
    thinking: { type: "disabled" },
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: JSON.stringify(byTopic) }],
    output_config: { format: { type: "json_schema", schema: SCHEMA } },
  };

  const resp = await fetch(ANTHROPIC_URL, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!resp.ok) {
    throw new Error(`Claude API ${resp.status}: ${await resp.text()}`);
  }
  const data = (await resp.json()) as { content: { type: string; text?: string }[] };
  const textPart = data.content.find((c) => c.type === "text" && c.text);
  if (!textPart?.text) throw new Error("Празен отговор от Claude.");
  return JSON.parse(textPart.text) as Digest;
}

/** Fetch news for all topics, then generate the digest. Returns null if there is no news. */
export async function generateDigest(topics: Topic[] = TOPICS): Promise<Digest | null> {
  const byTopic: { topic: string; items: NewsItem[] }[] = [];
  for (const t of topics) {
    const items = await fetchNews(t);
    if (items.length) byTopic.push({ topic: t.label, items });
  }
  if (!byTopic.length) return null;
  return buildDigest(byTopic);
}
