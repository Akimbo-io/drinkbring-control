/**
 * Broader web search for the competitor price lookup. Given a text query, return
 * organic web results ({title, url, snippet}). Keyless Bing organic scrape first
 * (reachable from Vercel datacenter IPs, free), SerpAPI google-engine fallback
 * only when SERPAPI_API_KEY is set (paid, ~$0.01). Mirrors the cost tiering in
 * src/lib/image-search.ts. BG market is forced so results skew to Bulgarian
 * shops. Fail-soft: any error yields [].
 */
import * as cheerio from "cheerio";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/** Parse a Bing organic SERP: each result is an <li class="b_algo"> with an
 *  <h2><a href> title and a <p> snippet. Pure (HTML in, hits out). */
export function parseBingOrganic(html) {
  const $ = cheerio.load(html);
  const out = [];
  $("li.b_algo").each((_, el) => {
    const a = $(el).find("h2 a").first();
    const url = a.attr("href") ?? "";
    const title = a.text().trim();
    const snippet = $(el).find("p").first().text().trim();
    if (/^https?:\/\//.test(url) && title) out.push({ title, url, snippet });
  });
  return out;
}

/** Keyless Bing organic web results (free, works on Vercel). BG market pinned via
 *  cookie + query params so the datacenter gets Bulgarian results. */
async function bingOrganic(query) {
  const url =
    `https://www.bing.com/search?q=${encodeURIComponent(query)}` +
    `&setmkt=bg-BG&setlang=bg&count=20`;
  try {
    const res = await fetch(url, {
      headers: {
        "user-agent": BROWSER_UA,
        "accept-language": "bg-BG,bg;q=0.9,en;q=0.8",
        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        cookie: "SRCHHPGUSR=SRCHLANG=bg; _EDGE_S=mkt=bg-bg; SRCHD=AF=NOFORM; _EDGE_CD=m=bg-bg",
      },
    });
    if (!res.ok) return [];
    return parseBingOrganic(await res.text());
  } catch {
    return [];
  }
}

/** Paid SerpAPI google-engine fallback, no key means no-op, no cost. */
async function serpApiOrganic(query) {
  const key = process.env.SERPAPI_API_KEY;
  if (!key) return [];
  try {
    const u = new URL("https://serpapi.com/search.json");
    u.searchParams.set("engine", "google");
    u.searchParams.set("q", query);
    u.searchParams.set("gl", "bg");
    u.searchParams.set("hl", "bg");
    u.searchParams.set("num", "20");
    u.searchParams.set("api_key", key);
    const res = await fetch(u);
    if (!res.ok) return [];
    const data = await res.json();
    return (data.organic_results ?? [])
      .map((r) => ({ title: r.title ?? "", url: r.link ?? "", snippet: r.snippet ?? "" }))
      .filter((r) => /^https?:\/\//.test(r.url) && r.title);
  } catch {
    return [];
  }
}

/** Organic web results for a query, Bing keyless first, SerpAPI fallback. */
export async function webSearch(query) {
  const bing = await bingOrganic(query);
  if (bing.length) return bing;
  return serpApiOrganic(query);
}

/** Single-attempt HTML GET for a shop page, NO retries, so a dead host costs at
 *  most `timeoutMs` (user-facing latency matters here, unlike the cron scraper).
 *  Returns the HTML text, or null on any non-200 / error / timeout. */
export async function fetchPage(url, timeoutMs = 5000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        "user-agent": BROWSER_UA,
        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "accept-language": "bg-BG,bg;q=0.9,en;q=0.8",
      },
      signal: ctrl.signal,
      redirect: "follow",
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}
