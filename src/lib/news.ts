/**
 * News feed fetching for the daily digest agent.
 *
 * Plain RSS/Atom over fetch — no parser dependency, the shapes we consume
 * are shallow (title/link/date/description per item). Every source is
 * fetched independently; a dead feed degrades the digest, never kills it.
 *
 * Source list verified live 2026-06-12 — regal.bg requires a full browser
 * UA (Cloudflare), the rest are plain WordPress/CMS feeds.
 */

export type NewsFeed = {
  id: string;
  name: string;
  url: string;
  lang: "bg" | "en";
};

export const FEEDS: NewsFeed[] = [
  // Bulgarian — local market, retail, regulation.
  // regal.bg's own /rss is behind Cloudflare TLS fingerprinting (403 for
  // undici even with full browser headers) — proxied via Google News RSS.
  { id: "regal",     name: "Regal.bg",             url: "https://news.google.com/rss/search?q=site:regal.bg&hl=bg&gl=BG&ceid=BG:bg", lang: "bg" },
  { id: "economic",  name: "Economic.bg / Бизнес", url: "https://www.economic.bg/rss/biznes.xml",      lang: "bg" },
  { id: "capital",   name: "Capital.bg",           url: "https://www.capital.bg/rss/",                 lang: "bg" },
  // English — global drinks industry. just-drinks.com: same CF block as regal.
  { id: "drinksbiz", name: "The Drinks Business",  url: "https://www.thedrinksbusiness.com/feed/",     lang: "en" },
  { id: "justdrinks",name: "Just Drinks",          url: "https://news.google.com/rss/search?q=site:just-drinks.com&hl=en-US&gl=US&ceid=US:en", lang: "en" },
  { id: "vinepair",  name: "VinePair",             url: "https://vinepair.com/feed/",                  lang: "en" },
  { id: "punch",     name: "PUNCH",                url: "https://punchdrink.com/feed/",                lang: "en" },
  // Social platforms — new formats, requirements and features for content on
  // Facebook, Instagram and TikTok (Frina, Sep 2026: weekly "what changed in
  // the rules for content"). Both via Google News RSS: a site: proxy for the
  // trade press and a topical query so platform announcements are caught.
  { id: "smtoday",   name: "Social Media Today",   url: "https://news.google.com/rss/search?q=site:socialmediatoday.com+(Instagram+OR+TikTok+OR+Facebook+OR+Reels)+when:7d&hl=en-US&gl=US&ceid=US:en", lang: "en" },
  { id: "platforms", name: "Платформи (FB/IG/TikTok)", url: "https://news.google.com/rss/search?q=(Instagram+OR+TikTok+OR+%22Facebook+Reels%22)+(update+OR+feature+OR+requirement+OR+format+OR+algorithm+OR+creators)+when:7d&hl=en-US&gl=US&ceid=US:en", lang: "en" },
];

export type NewsItem = {
  source: string;      // feed id
  sourceName: string;
  lang: "bg" | "en";
  title: string;
  url: string;
  publishedAt: string | null; // ISO, null when the feed omits/garbles dates
  description: string;        // plain text, trimmed
};

export type FeedFetchResult = {
  id: string;
  name: string;
  fetched: number;
  error?: string;
};

// regal.bg serves Cloudflare's challenge page to bare clients.
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const FETCH_TIMEOUT_MS = 12_000;
const MAX_ITEMS_PER_FEED = 30;
const MAX_DESCRIPTION_CHARS = 400;

/** Minimal HTML-entity decode for the handful RSS titles actually use. */
function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function stripCdata(s: string): string {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
}

function stripTags(s: string): string {
  return s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function firstTag(block: string, tag: string): string | null {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? m[1] : null;
}

function cleanText(raw: string | null): string {
  if (!raw) return "";
  return decodeEntities(stripTags(stripCdata(raw)));
}

function parseDate(raw: string | null): string | null {
  if (!raw) return null;
  const d = new Date(cleanText(raw));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Parse RSS 2.0 <item> blocks; falls back to Atom <entry>. */
function parseFeedXml(xml: string, feed: NewsFeed): NewsItem[] {
  const out: NewsItem[] = [];
  const itemBlocks =
    xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ??
    xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) ??
    [];

  for (const block of itemBlocks) {
    const title = cleanText(firstTag(block, "title"));
    // RSS: <link>url</link>. Atom: <link href="url"/>.
    let url = cleanText(firstTag(block, "link"));
    if (!url) {
      const href = block.match(/<link[^>]*href="([^"]+)"/i);
      url = href ? decodeEntities(href[1]) : "";
    }
    if (!title || !/^https?:\/\//.test(url)) continue;

    const publishedAt =
      parseDate(firstTag(block, "pubDate")) ??
      parseDate(firstTag(block, "published")) ??
      parseDate(firstTag(block, "dc:date")) ??
      parseDate(firstTag(block, "updated"));

    const description = cleanText(
      firstTag(block, "description") ??
        firstTag(block, "content:encoded") ??
        firstTag(block, "summary"),
    ).slice(0, MAX_DESCRIPTION_CHARS);

    out.push({
      source: feed.id,
      sourceName: feed.name,
      lang: feed.lang,
      title,
      url,
      publishedAt,
      description,
    });
    if (out.length >= MAX_ITEMS_PER_FEED) break;
  }
  return out;
}

async function fetchFeed(
  feed: NewsFeed,
): Promise<{ items: NewsItem[]; result: FeedFetchResult }> {
  try {
    const res = await fetch(feed.url, {
      headers: { "user-agent": UA, accept: "application/rss+xml, application/xml, text/xml, */*" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    if (!/<rss|<feed|<channel/i.test(xml.slice(0, 2000))) {
      throw new Error("response is not RSS/Atom (challenge page?)");
    }
    const items = parseFeedXml(xml, feed);
    return { items, result: { id: feed.id, name: feed.name, fetched: items.length } };
  } catch (e) {
    return {
      items: [],
      result: {
        id: feed.id,
        name: feed.name,
        fetched: 0,
        error: (e as Error).message.slice(0, 120),
      },
    };
  }
}

/** Fetch every feed in parallel. Never throws — failures land in results[]. */
export async function fetchAllFeeds(): Promise<{
  items: NewsItem[];
  results: FeedFetchResult[];
}> {
  const settled = await Promise.all(FEEDS.map((f) => fetchFeed(f)));
  return {
    items: settled.flatMap((s) => s.items),
    results: settled.map((s) => s.result),
  };
}
