/**
 * News digest agent (bonus "Новинарски дайджест" from the spec).
 *
 * Pipeline: fetch RSS feeds → drop stale/already-shown links → Claude picks
 * the ≤8 items worth Пламен's attention and writes Bulgarian summaries →
 * upsert today's row in news_digests (re-runs replace, never duplicate).
 *
 * Claude returns index references into the scanned list — URLs and sources
 * are mapped back in code so the model can't hallucinate links.
 */
import { getSupabaseSystemClient } from "@/lib/supabase/system";
import { fetchAllFeeds, type FeedFetchResult, type NewsItem } from "@/lib/news";

const MODEL = "claude-sonnet-4-6";
const ANTHROPIC_VERSION = "2023-06-01";

/** Items older than this never enter the prompt. */
const MAX_AGE_DAYS = 4;
/** Cap the prompt size; feeds together can return 200+ items. */
const MAX_SCANNED_ITEMS = 72;
/** How many past digests to check when deduping links. */
const DEDUPE_DIGESTS = 3;

export const DIGEST_CATEGORIES = [
  "Пазар и тенденции",
  "Конкуренция и търговия",
  "Регулации и акцизи",
  "Продукти и брандове",
  "Социални мрежи и формати",
] as const;

export type DigestItem = {
  title_bg: string;
  summary_bg: string;
  category: string;
  source: string;       // human name, e.g. "Regal.bg"
  url: string;
  published_at: string | null;
  lang: "bg" | "en";
};

export type DigestRunSummary = {
  ok: boolean;
  digestDate: string;
  digestId: number | null;
  itemsScanned: number;
  itemsPicked: number;
  sources: FeedFetchResult[];
  error?: string;
};

const SYSTEM_PROMPT = `Ти си редактор на кратък сутрешен новинарски дайджест за Пламен — управителя на DrinkBring, онлайн магазин за алкохолни напитки в България.

Получаваш списък от новинарски заглавия (български и английски източници). Избери САМО тези, които реално си струват вниманието му — между 3 и 8 броя. Релевантно е: пазарът на алкохол и напитки (тенденции, цени, потребление), българската търговия на дребно и e-commerce, акцизи/регулации/етикетиране, значими новини за брандове и категории (уиски, вино, бира, ракия, джин и т.н.), логистика и доставки в България, и НОВИ изисквания, формати и функции във Facebook, Instagram и TikTok, които засягат как един магазин публикува съдържание (Reels, дължини на видео, правила за реклама на алкохол, промени в обхвата). НЕрелевантно е: политика без търговско значение, спорт, крипто, козметични корпоративни новини от далечни пазари.

За всеки избран материал:
- title_bg: заглавие на български (преведи английските; кратко и информативно)
- summary_bg: 1–2 изречения на български — какво е новото и защо го засяга
- category: точно една от: ${DIGEST_CATEGORIES.join(" | ")}

Освен това напиши "lead" — 2–3 изречения "Накратко" на български, които обобщават най-важното от деня за бизнеса му.

Отговаряй САМО с валиден JSON без markdown ограждане, точно в този формат:
{"lead": "...", "items": [{"i": <индекс от списъка>, "title_bg": "...", "summary_bg": "...", "category": "..."}]}

Ако нищо не е релевантно, върни {"lead": "Днес няма значими новини за бранша.", "items": []}.`;

/** Today's date in the shop's timezone (Sofia), as YYYY-MM-DD. */
export function sofiaToday(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Sofia" });
}

function isFresh(item: NewsItem, now: number): boolean {
  if (!item.publishedAt) return true; // some feeds omit dates; keep, Claude filters
  const age = now - new Date(item.publishedAt).getTime();
  return age <= MAX_AGE_DAYS * 24 * 3600 * 1000;
}

async function loadRecentUrls(today: string): Promise<Set<string>> {
  try {
    const sb = await getSupabaseSystemClient();
    // Strictly BEFORE today — a re-run replaces today's row, so today's own
    // picks must not dedupe themselves out of the regenerated digest.
    const { data } = await sb
      .from("news_digests")
      .select("items")
      .lt("digest_date", today)
      .order("digest_date", { ascending: false })
      .limit(DEDUPE_DIGESTS);
    const urls = new Set<string>();
    for (const row of data ?? []) {
      for (const it of (row.items as DigestItem[]) ?? []) {
        if (it?.url) urls.add(it.url);
      }
    }
    return urls;
  } catch {
    return new Set();
  }
}

type ModelPick = { i: number; title_bg: string; summary_bg: string; category: string };
type ModelResponse = { lead: string; items: ModelPick[] };

/** Pull the first {...} block out of the response — survives ```json fences
 *  and stray prose around the object. Throws when there is no parseable JSON
 *  (e.g. output truncated mid-string). */
function extractJson(text: string): ModelResponse {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new Error(`model response has no JSON object: ${text.slice(0, 160)}`);
  }
  let parsed: ModelResponse;
  try {
    parsed = JSON.parse(text.slice(start, end + 1)) as ModelResponse;
  } catch {
    throw new Error(`model response is not JSON: ${text.slice(0, 160)}`);
  }
  if (typeof parsed.lead !== "string" || !Array.isArray(parsed.items)) {
    throw new Error("model JSON missing lead/items");
  }
  return parsed;
}

async function callClaudeOnce(list: unknown[]): Promise<ModelResponse> {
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
      max_tokens: 4000,
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: `Днешните заглавия:\n${JSON.stringify(list, null, 1)}`,
        },
      ],
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Anthropic HTTP ${res.status}: ${body.slice(0, 200)}`);
  }
  const data = (await res.json()) as { content?: { type: string; text?: string }[] };
  const text = data.content
    ?.filter((b) => b.type === "text")
    .map((b) => b.text ?? "")
    .join("")
    .trim();
  if (!text) throw new Error("Anthropic returned empty content");
  return extractJson(text);
}

async function curateWithClaude(scanned: NewsItem[]): Promise<ModelResponse> {
  const list = scanned.map((it, i) => ({
    i,
    source: it.sourceName,
    lang: it.lang,
    published_at: it.publishedAt,
    title: it.title,
    description: it.description,
  }));

  // One retry: a daily cron that dies on a single malformed/truncated
  // response (observed in testing) is a worse failure mode than 1 extra call.
  try {
    return await callClaudeOnce(list);
  } catch (first) {
    try {
      return await callClaudeOnce(list);
    } catch {
      throw first;
    }
  }
}

/**
 * Run the whole digest pipeline and store today's row.
 * Never throws — the summary carries any error so cron callers can log it.
 */
export async function generateNewsDigest(): Promise<DigestRunSummary> {
  const digestDate = sofiaToday();
  const base: Omit<DigestRunSummary, "ok"> = {
    digestDate,
    digestId: null,
    itemsScanned: 0,
    itemsPicked: 0,
    sources: [],
  };

  try {
    const [{ items, results }, seenUrls] = await Promise.all([
      fetchAllFeeds(),
      loadRecentUrls(digestDate),
    ]);
    base.sources = results;

    const now = Date.now();
    const fresh = items
      .filter((it) => isFresh(it, now) && !seenUrls.has(it.url))
      // Newest first so the truncation below drops the oldest, not a feed.
      .sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""))
      .slice(0, MAX_SCANNED_ITEMS);
    base.itemsScanned = fresh.length;

    let lead = "Днес няма нови значими материали от следените източници.";
    let picked: DigestItem[] = [];

    if (fresh.length > 0) {
      const curated = await curateWithClaude(fresh);
      lead = curated.lead.trim() || lead;
      picked = curated.items
        .filter((p) => Number.isInteger(p.i) && p.i >= 0 && p.i < fresh.length)
        .map((p) => {
          const src = fresh[p.i];
          return {
            title_bg: String(p.title_bg ?? src.title).slice(0, 200),
            summary_bg: String(p.summary_bg ?? "").slice(0, 500),
            category: DIGEST_CATEGORIES.includes(
              p.category as (typeof DIGEST_CATEGORIES)[number],
            )
              ? p.category
              : DIGEST_CATEGORIES[0],
            source: src.sourceName,
            url: src.url,
            published_at: src.publishedAt,
            lang: src.lang,
          };
        });
    }
    base.itemsPicked = picked.length;

    const sb = await getSupabaseSystemClient();
    const { data, error } = await sb.rpc("news_digest_upsert", {
      p_digest_date: digestDate,
      p_lead_md: lead,
      p_items: picked as unknown as Record<string, unknown>[],
      p_sources: results as unknown as Record<string, unknown>[],
      p_items_scanned: base.itemsScanned,
      p_model: fresh.length > 0 ? MODEL : null,
    });
    if (error) throw new Error(`news_digest_upsert: ${error.message}`);
    base.digestId = Number(data);

    return { ok: true, ...base };
  } catch (e) {
    return { ok: false, ...base, error: (e as Error).message };
  }
}
