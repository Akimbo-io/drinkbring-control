/**
 * Broader web search for the competitor price lookup. Given a text query, return
 * organic web results ({title, url, snippet}). Engines are tried in order and the
 * first with results wins: DuckDuckGo HTML (clean result URLs, best quality, but
 * often blocked from datacenter IPs), then keyless Bing organic (reachable from
 * Vercel datacenters, but wraps every URL in a /ck/a redirect we decode), then a
 * paid SerpAPI google fallback that is a no-op unless SERPAPI_API_KEY is set.
 * Mirrors the cost/reachability tiering in src/lib/image-search.ts. BG market is
 * forced so results skew Bulgarian. Fail-soft: any error yields [].
 */
import * as cheerio from "cheerio";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/** fetch() with a hard timeout. Returns the Response, or null on error/timeout. */
async function fetchWithTimeout(url, opts, timeoutMs) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** True if a URL points back at a search engine (an undecoded redirect), so we
 *  drop it rather than fetch the engine instead of the shop. */
function isEngineHost(url) {
  try {
    const h = new URL(url).hostname;
    return /(^|\.)(bing|duckduckgo|google)\.com$/.test(h);
  } catch {
    return true;
  }
}

/** Decode a Bing /ck/a click-tracking redirect to the real destination. Bing
 *  wraps every organic result link; the real URL is the `u` param, base64url with
 *  a leading "a1" marker. Non-redirect URLs pass through unchanged. */
export function unwrapBing(href) {
  try {
    const u = new URL(href, "https://www.bing.com");
    if (/(^|\.)bing\.com$/.test(u.hostname) && u.pathname.includes("/ck/a")) {
      let p = u.searchParams.get("u") || "";
      if (p.startsWith("a1")) p = p.slice(2);
      const decoded = Buffer.from(p, "base64url").toString("utf8");
      if (/^https?:\/\//.test(decoded)) return decoded;
    }
    return href;
  } catch {
    return href;
  }
}

/** Decode a DuckDuckGo /l/?uddg= redirect to the real URL. */
function unwrapDdg(href) {
  try {
    const u = new URL(href, "https://duckduckgo.com");
    const t = u.searchParams.get("uddg");
    return t || href;
  } catch {
    return href;
  }
}

/** Keep the first occurrence of each URL. */
function dedupeByUrl(hits) {
  const seen = new Set();
  const out = [];
  for (const h of hits) {
    if (seen.has(h.url)) continue;
    seen.add(h.url);
    out.push(h);
  }
  return out;
}

/** Parse a DuckDuckGo HTML SERP (html.duckduckgo.com/html). PURE. */
export function parseDdgHtml(html) {
  const $ = cheerio.load(html);
  const out = [];
  $("a.result__a").each((_, el) => {
    const url = unwrapDdg($(el).attr("href") || "");
    const title = $(el).text().trim();
    const snippet = $(el).closest(".result__body").find(".result__snippet").first().text().trim();
    if (/^https?:\/\//.test(url) && title && !isEngineHost(url)) {
      out.push({ title, url, snippet });
    }
  });
  return dedupeByUrl(out);
}

/** Parse a Bing organic SERP. Each result is <li class="b_algo"> with an
 *  <h2><a href> title (href is a /ck/a redirect, decoded here) and a <p> snippet.
 *  PURE. */
export function parseBingOrganic(html) {
  const $ = cheerio.load(html);
  const out = [];
  $("li.b_algo").each((_, el) => {
    const a = $(el).find("h2 a").first();
    const url = unwrapBing(a.attr("href") || "");
    const title = a.text().trim();
    const snippet = $(el).find("p").first().text().trim();
    if (/^https?:\/\//.test(url) && title && !isEngineHost(url)) {
      out.push({ title, url, snippet });
    }
  });
  return dedupeByUrl(out);
}

/** DuckDuckGo HTML endpoint: clean result URLs, best quality when reachable. */
async function ddgHtmlSearch(query) {
  try {
    const res = await fetchWithTimeout(
      `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=bg-bg`,
      {
        headers: {
          "user-agent": BROWSER_UA,
          "accept-language": "bg-BG,bg;q=0.9,en;q=0.8",
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
      },
      6000,
    );
    if (!res || !res.ok) return [];
    return parseDdgHtml(await res.text());
  } catch {
    return [];
  }
}

/** Keyless Bing organic web results (reachable from Vercel datacenter IPs). BG
 *  market pinned via cookie + query params. */
async function bingOrganic(query) {
  const url =
    `https://www.bing.com/search?q=${encodeURIComponent(query)}` +
    `&setmkt=bg-BG&setlang=bg&count=20`;
  try {
    const res = await fetchWithTimeout(
      url,
      {
        headers: {
          "user-agent": BROWSER_UA,
          "accept-language": "bg-BG,bg;q=0.9,en;q=0.8",
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          cookie: "SRCHHPGUSR=SRCHLANG=bg; _EDGE_S=mkt=bg-bg; SRCHD=AF=NOFORM; _EDGE_CD=m=bg-bg",
        },
      },
      6000,
    );
    if (!res || !res.ok) return [];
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
    const res = await fetchWithTimeout(u, {}, 6000);
    if (!res || !res.ok) return [];
    const data = await res.json();
    return (data.organic_results ?? [])
      .map((r) => ({ title: r.title ?? "", url: r.link ?? "", snippet: r.snippet ?? "" }))
      .filter((r) => /^https?:\/\//.test(r.url) && r.title);
  } catch {
    return [];
  }
}

/** Organic web results for a query. DuckDuckGo first, Bing fallback, SerpAPI last.
 *  Returns the first engine that yields any hits. */
export async function webSearch(query) {
  const ddg = await ddgHtmlSearch(query);
  if (ddg.length) return ddg;
  const bing = await bingOrganic(query);
  if (bing.length) return bing;
  return serpApiOrganic(query);
}

/** Single-attempt HTML GET for a shop page, NO retries, timeout-bounded. */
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
