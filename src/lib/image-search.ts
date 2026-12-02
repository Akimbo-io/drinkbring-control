/**
 * Free product-photo lookup via DuckDuckGo image search.
 *
 * Used by the sheet-upload catalog pipeline to find a white-background source
 * photo for a freshly-imported product (which has no image of its own yet) so
 * Valentin's kie.ai prompts have something to work from as `filesUrl`.
 *
 * DDG's "i.js" JSON endpoint is unofficial — it takes a `vqd` anti-bot token
 * scraped from the HTML search page on each call. No auth. Fragile by nature;
 * fail-soft (returns null) so the caller can skip image gen for that row.
 */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { askVisionYesNo, describeVisionFailures, visionCheckConfigured, type VisionFailure } from "@/lib/vision-check";

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

async function getVqd(query: string): Promise<string | null> {
  const url = `https://duckduckgo.com/?q=${encodeURIComponent(query)}&iar=images&iax=images&ia=images`;
  const res = await fetch(url, { headers: { "user-agent": UA } });
  if (!res.ok) return null;
  const html = await res.text();
  const m =
    html.match(/vqd=['"]([^'"]+)['"]/) ||
    html.match(/vqd=([0-9-]+)/);
  return m?.[1] ?? null;
}

type DdgImage = {
  image: string;
  /** DDG/Bing-proxied preview (tse*.mm.bing.net) — always fetchable, unlike the
   *  original `image` which source sites frequently hotlink-block with a 403. */
  thumbnail?: string;
  /** Result caption — used to bias logo search toward the plain brand mark. */
  title?: string;
  /** The page the image sits on. With the title, where a release year or an
   *  age usually appears when the image file itself has a random name. */
  url?: string;
  width?: number;
  height?: number;
  source?: string;
};

/**
 * Rebuild a Bing/DDG image-proxy URL asking for a ~1254px render at the source's
 * native aspect. Non-Bing URLs (or any parse error) are returned untouched.
 *
 * This is a FALLBACK, never the first choice. The proxy is bigger than the
 * default ~474px thumbnail and never hotlink-blocks, but it does not hold the
 * original — it upscales its own small cached copy, so the extra pixels are
 * interpolated, not real. Always try the original URL first; reach for this only
 * when the original refuses to serve.
 */
function biggerBingThumbnail(url: string, ow?: number, oh?: number): string {
  try {
    const u = new URL(url);
    if (!/\bbing\.(net|com)$/.test(u.hostname) || !u.pathname.includes("/th/id/")) return url;
    const LONG = 1254;
    let w = LONG;
    let h = LONG;
    if (ow && oh && ow > 0 && oh > 0) {
      const s = LONG / Math.max(ow, oh);
      w = Math.round(ow * s);
      h = Math.round(oh * s);
    }
    u.searchParams.set("w", String(w));
    u.searchParams.set("h", String(h));
    u.searchParams.set("rs", "1");
    u.searchParams.set("pid", "Api");
    return u.toString();
  } catch {
    return url;
  }
}

/** The DuckDuckGo half of the source search (free, but blocked from datacenter
 *  IPs so it returns [] on Vercel). Returns an ORDERED list of candidate photo
 *  URLs — each hit's original first, then its proxied thumbnail as the fallback
 *  for when the source site hotlink-blocks the original with a 403 — so the
 *  caller can relevance-check each and keep the first that is a real product. */
/** What one search engine did for a query — kept so a "no photo" result can
 *  say WHY (engine blocked, throttled, out of credits) instead of just failing. */
export type EngineOutcome = {
  engine: "competitor" | "ddg" | "bing" | "serpapi";
  /** ok: answered (maybe with 0 hits) · blocked: refused/throttled/unreachable ·
   *  error: a keyed API answered with an error · skipped: not configured. */
  status: "ok" | "blocked" | "error" | "skipped";
  candidates: string[];
  /** Per candidate URL: the search result's own text (caption + page link).
   *  Checked for a different age, edition or release year alongside the URL. */
  texts?: Record<string, string>;
  httpStatus?: number;
  detail?: string;
};

async function ddgProductCandidates(query: string): Promise<EngineOutcome> {
  const fail = (detail: string, httpStatus?: number): EngineOutcome => ({
    engine: "ddg", status: "blocked", candidates: [], detail, httpStatus,
  });
  try {
    const vqd = await getVqd(query);
    if (!vqd) return fail("no vqd token (DuckDuckGo blocks datacenter IPs)");
    const url = `https://duckduckgo.com/i.js?l=us-en&o=json&q=${encodeURIComponent(query)}&vqd=${vqd}&f=,,,&p=1`;
    const res = await fetch(url, {
      headers: { "user-agent": UA, referer: "https://duckduckgo.com/" },
    });
    if (!res.ok) return fail(`i.js HTTP ${res.status}`, res.status);
    const json = (await res.json()) as { results?: DdgImage[]; challenge?: unknown };
    // An anti-bot challenge answers 202 with {challenge: ...} and no results:
    // that is DuckDuckGo refusing us, not "nothing found".
    if (json.challenge || !Array.isArray(json.results))
      return fail(`anti-bot challenge (i.js HTTP ${res.status})`, res.status);
    const out: string[] = [];
    const texts: Record<string, string> = {};
    let hits = 0;
    for (const r of json.results) {
      // Skip tiny thumbnails (icons, favicons) — they make mushy output.
      if ((r.width ?? 0) < 300 || (r.height ?? 0) < 300) continue;
      // Judge the hit by its ORIGINAL host and drop both entries together. The
      // proxy URL is always bing.net, so a per-URL host filter downstream sees
      // nothing wrong with it and happily serves the watermarked Alamy frame it
      // is caching — which is exactly what Bombay Sapphire ended up with, black
      // "alamy" bar composited onto the slide as a second object on the floor.
      if (r.image && isUnusableSource(r.image)) continue;
      // ORIGINAL first, proxy second — the same order bingCandidates uses, and
      // for the same reason: biggerBingThumbnail ASKS the proxy for a 1254px
      // render, but the proxy only ever upscales its own small cached thumbnail.
      // It answers 200 with a nominally-1254px file carrying ~300px of real
      // detail (47kB for 1.5Mpx), so thumb-first quietly built every studio
      // slide out of mush. fetchImageBytes validates each candidate in turn, so
      // a hotlink-blocked original just falls through to the proxy as before.
      const text = `${r.title ?? ""} ${r.url ?? ""}`.trim();
      if (r.image && !out.includes(r.image)) out.push(r.image);
      const proxy = r.thumbnail ? biggerBingThumbnail(r.thumbnail, r.width, r.height) : "";
      if (proxy && !out.includes(proxy)) out.push(proxy);
      // The proxy URL is a random id, so the result text is all it has to go on.
      for (const u of [r.image, proxy]) if (u && text && !texts[u]) texts[u] = text;
      // Count SEARCH HITS, not URLs. Each hit contributes two entries (its
      // original plus the proxy fallback), so the old `out.length >= 8` cap
      // quietly halved the pool to four results the moment originals were added
      // alongside proxies — and the best photo for Monkey Shoulder sits seventh.
      hits += 1;
      if (hits >= 10) break;
    }
    return { engine: "ddg", status: "ok", candidates: out, texts };
  } catch (e) {
    return fail(`fetch failed: ${(e as Error).message}`);
  }
}

/**
 * Paid SerpAPI Google-Images fallback. Only runs when SERPAPI_API_KEY is set, so
 * locally (where the free DuckDuckGo search works) it never fires and costs
 * nothing. On Vercel — where DuckDuckGo is blocked by datacenter-IP filtering —
 * this is what makes auto-search work. ~$0.01 per lookup.
 */
async function serpApiImage(query: string): Promise<string | null> {
  const key = process.env.SERPAPI_API_KEY;
  if (!key) return null;
  try {
    const u = new URL("https://serpapi.com/search.json");
    u.searchParams.set("engine", "google_images");
    u.searchParams.set("q", query);
    u.searchParams.set("ijn", "0");
    u.searchParams.set("api_key", key);
    const res = await fetch(u);
    if (!res.ok) {
      console.warn(`logo search: SerpAPI HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
      return null;
    }
    const data = (await res.json()) as {
      images_results?: Array<{
        original?: string;
        thumbnail?: string;
        original_width?: number;
        original_height?: number;
      }>;
    };
    const results = data.images_results ?? [];
    const good =
      results.find(
        (r) => r.original && (r.original_width ?? 0) >= 300 && (r.original_height ?? 0) >= 300,
      ) ?? results[0];
    return good?.original ?? good?.thumbnail ?? null;
  } catch {
    return null;
  }
}

/** Paid SerpAPI Google-Images candidates — same gating as serpApiImage (no key =
 *  no-op, no cost). Returns an ordered list so the caller can relevance-check
 *  each. Google Images ranks relevance well, so this is the strong fallback when
 *  the free engines only turn up off-topic junk. */
async function serpApiCandidates(query: string): Promise<EngineOutcome> {
  const key = process.env.SERPAPI_API_KEY;
  if (!key) return { engine: "serpapi", status: "skipped", candidates: [], detail: "SERPAPI_API_KEY not set" };
  try {
    const u = new URL("https://serpapi.com/search.json");
    u.searchParams.set("engine", "google_images");
    u.searchParams.set("q", query);
    u.searchParams.set("ijn", "0");
    u.searchParams.set("api_key", key);
    const res = await fetch(u);
    if (!res.ok) {
      // Out of credits (429), bad key (401), etc. Log the status AND body (never
      // the URL — it carries the key), so the cause is visible in Vercel logs.
      const body = (await res.text().catch(() => "")).slice(0, 300);
      console.warn(`source search: SerpAPI HTTP ${res.status}: ${body}`);
      return { engine: "serpapi", status: "error", candidates: [], httpStatus: res.status, detail: serpErrorText(body) };
    }
    const data = (await res.json()) as {
      error?: string;
      images_results?: Array<{
        original?: string;
        thumbnail?: string;
        original_width?: number;
        original_height?: number;
      }>;
    };
    // SerpAPI answers 200 + {error} for "no results", which is not a failure.
    if (data.error && !/hasn't returned any results/i.test(data.error)) {
      console.warn(`source search: SerpAPI error: ${data.error}`);
      return { engine: "serpapi", status: "error", candidates: [], httpStatus: res.status, detail: data.error };
    }
    const out: string[] = [];
    for (const r of data.images_results ?? []) {
      if ((r.original_width ?? 0) < 300 || (r.original_height ?? 0) < 300) continue;
      const u2 = r.original ?? r.thumbnail;
      if (u2 && !out.includes(u2)) out.push(u2);
      if (out.length >= 8) break;
    }
    return { engine: "serpapi", status: "ok", candidates: out };
  } catch (e) {
    console.warn(`source search: SerpAPI request failed: ${(e as Error).message}`);
    return { engine: "serpapi", status: "error", candidates: [], detail: (e as Error).message };
  }
}

/** SerpAPI error bodies are JSON {"error": "..."}; fall back to the raw text. */
function serpErrorText(body: string): string {
  try {
    const j = JSON.parse(body) as { error?: string };
    if (j.error) return j.error;
  } catch {
    /* not JSON */
  }
  return body;
}

const BING_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

/** Upsize a Bing image-proxy thumbnail (ts*.mm.bing.net/th?id=...) to a crisp
 *  ~1254px render. The Bing proxy is always fetchable and never hotlink-blocks. */
function biggerBingTh(url: string): string {
  try {
    const u = new URL(url.replace(/&amp;/g, "&"));
    if (!/\bbing\.(net|com)$/.test(u.hostname)) return url;
    u.searchParams.set("w", "1254");
    u.searchParams.set("h", "1254");
    u.searchParams.set("rs", "1");
    u.searchParams.set("pid", "Api");
    return u.toString();
  } catch {
    return url;
  }
}

type BingHit = { murl: string; turl: string; /** page URL + caption, for the relevance check */ text: string };

/** Parse Bing image-result HTML: each hit carries an `m="..."` attribute of
 *  HTML-escaped JSON with the original URL (`murl`) and a Bing-proxied thumbnail
 *  (`turl`, always fetchable). */
function parseBingHits(html: string): BingHit[] {
  const hits: BingHit[] = [];
  for (const m of html.matchAll(/\sm="([^"]+)"/g)) {
    try {
      const j = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&")) as {
        murl?: string;
        turl?: string;
        purl?: string;
        t?: string;
      };
      if (j.murl) hits.push({ murl: j.murl, turl: j.turl ?? "", text: `${j.purl ?? ""} ${j.t ?? ""}` });
    } catch {
      /* not an image-result attribute */
    }
    if (hits.length >= 40) break;
  }
  return hits;
}

/**
 * Scrape Bing image search — keyless and free, and (unlike DuckDuckGo) reachable
 * from datacenter IPs, so it works on Vercel. The plain search page serves a
 * DEGRADED grid to datacenter IPs (≈2 results, often off-topic) which is what let
 * junk sources through. The `/images/async` scroll endpoint returns the full
 * result grid regardless, so we hit that first (with a consent-skip cookie + an
 * explicit en-US market so Bing doesn't wall us behind a GDPR interstitial), and
 * fall back to the search page only if async yields nothing.
 */
async function bingSearch(query: string): Promise<BingHit[]> {
  return (await bingSearchOutcome(query)).hits;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Bing throttles quietly: after a handful of quick requests `/images/async`
 * answers 200 with an EMPTY body (measured: 35 results -> 0 within 10 requests,
 * even from a home IP). So async gets one retry after a short backoff, then the
 * regular search page is tried. Reports how it went so the caller can tell
 * "Bing had nothing" from "Bing was throttling us".
 */
async function bingSearchOutcome(
  query: string,
): Promise<{ hits: BingHit[]; status: "ok" | "blocked"; detail: string }> {
  const q = encodeURIComponent(query);
  const headers = {
    "user-agent": BING_UA,
    "accept-language": "en-US,en;q=0.9",
    accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    // Skip the consent/region interstitial that Bing shows unknown IPs and pin
    // an English market, so the datacenter gets the real result grid.
    cookie: "SRCHHPGUSR=SRCHLANG=en; _EDGE_S=mkt=en-us; SRCHD=AF=NOFORM; _EDGE_CD=m=en-us",
  };
  const asyncUrl = `https://www.bing.com/images/async?q=${q}&first=1&count=35&mmasync=1&mkt=en-US&adlt=off`;
  const attempts: Array<{ url: string; label: string; waitMs: number }> = [
    { url: asyncUrl, label: "async", waitMs: 0 },
    { url: asyncUrl, label: "async-retry", waitMs: 900 },
    {
      url: `https://www.bing.com/images/search?q=${q}&form=HDRSC2&first=1&count=35&mkt=en-US`,
      label: "search",
      waitMs: 0,
    },
  ];
  const notes: string[] = [];
  for (const a of attempts) {
    if (a.waitMs) await sleep(a.waitMs);
    try {
      const res = await fetch(a.url, { headers });
      if (!res.ok) {
        notes.push(`${a.label}: HTTP ${res.status}`);
        continue;
      }
      const body = await res.text();
      const hits = parseBingHits(body);
      if (hits.length) return { hits, status: "ok", detail: `${a.label}: ${hits.length} hits` };
      notes.push(`${a.label}: ${body.trim().length ? "0 hits" : "empty body"}`);
    } catch (e) {
      notes.push(`${a.label}: ${(e as Error).message}`);
    }
  }
  // An empty body or an HTTP error is Bing throttling/blocking us; pages that
  // rendered but simply had no image hits mean the query found nothing.
  const throttled = notes.some((n) => /empty body|HTTP|fetch|failed|abort/i.test(n));
  return { hits: [], status: throttled ? "blocked" : "ok", detail: notes.join(", ") };
}

/** Keyless Bing product-photo candidates (works from datacenter IPs, so this is
 *  what powers auto-search on Vercel). Offers the always-fetchable upsized Bing
 *  proxy thumbnail first, then the original (often hotlink-blocked); the caller
 *  fetches + relevance-checks them in order. */
/** Words of a search query that say nothing about WHICH product it is. */
const GENERIC_QUERY_WORDS = new Set([
  "bottle", "white", "background", "gift", "set", "box", "glasses", "with", "the",
  "whisky", "whiskey", "wine", "beer", "vodka", "gin", "rum", "cognac", "brandy", "liqueur",
  "year", "years", "old", "and", "can",
]);

/**
 * True when a Bing hit mentions the product at all — one distinctive word of the
 * query (a brand word: "chivas", "laphroaig") in its image URL, page URL or
 * caption. A THROTTLED Bing search page does not fail: it serves a degraded,
 * off-topic grid (measured: a pink-sky wallpaper as the top hit for Chivas Regal
 * 18), and with no photo check that junk would ship. Cyrillic-only queries have
 * no Latin tokens to test, so they pass unfiltered, as before.
 */
export function bingHitMentionsProduct(query: string, haystack: string): boolean {
  const wanted = urlTokens(query).filter((t) => t.length >= 3 && !/^\d+$/.test(t) && !GENERIC_QUERY_WORDS.has(t));
  if (!wanted.length) return true;
  const hay = new Set(urlTokens(haystack));
  const joined = [...hay].join("");
  return wanted.some((t) => hay.has(t) || joined.includes(t));
}

async function bingCandidates(query: string): Promise<EngineOutcome> {
  const res = await bingSearchOutcome(query);
  const relevant = res.hits.filter((h) => bingHitMentionsProduct(query, `${h.murl} ${h.text}`));
  const dropped = res.hits.length - relevant.length;
  const out: string[] = [];
  const texts: Record<string, string> = {};
  for (const h of relevant.slice(0, 15)) {
    // ORIGINAL first, proxy second. `biggerBingTh` asks the proxy for a 1254px
    // render, but the proxy only ever upscales its own cached thumbnail — so
    // thumb-first meant every studio slide was built from a soft, re-compressed
    // copy even when a crisp original was one URL away. The original can
    // hotlink-block or 404, which is exactly what the proxy is a fallback FOR:
    // fetchImageBytes validates each candidate, so a dead original just falls
    // through to the proxy instead of costing us the picture.
    if (h.murl && !out.includes(h.murl)) out.push(h.murl);
    if (h.turl) {
      const big = biggerBingTh(h.turl);
      if (!out.includes(big)) out.push(big);
      if (h.text.trim() && !texts[big]) texts[big] = h.text.trim();
    }
    if (h.murl && h.text.trim() && !texts[h.murl]) texts[h.murl] = h.text.trim();
  }
  // Hits that ALL fail the relevance check are the throttled, degraded grid.
  const degraded = res.hits.length > 0 && relevant.length === 0;
  return {
    engine: "bing",
    status: degraded ? "blocked" : res.status,
    candidates: out,
    texts,
    detail: dropped ? `${res.detail}; ${dropped} off-topic dropped${degraded ? " (degraded grid, likely throttled)" : ""}` : res.detail,
  };
}

/** Keyless Bing brand-logo lookup. Returns ONLY a truly-transparent original
 *  PNG/SVG (validated over the wire). We deliberately do NOT fall back to the
 *  Bing-proxied thumbnail: those are screenshots of logo-site pages and often
 *  bake in a transparency CHECKERBOARD, which composites into an ugly slide. A
 *  clean logo or nothing — the brand slide is cosmetic and skips gracefully. On
 *  datacenter IPs many logo hosts block hotlinking, so this often returns null
 *  on Vercel (brand slide skips), while clean logos still resolve from a home IP. */
async function bingLogo(brand: string): Promise<string | null> {
  if (!brand) return null;
  const hits = await bingSearch(`${brand} logo png transparent`);
  for (const h of hits.slice(0, 8)) {
    if (h.murl && /\.(png|svg)(\?|$)/i.test(h.murl) && (await urlYieldsImage(h.murl))) return h.murl;
  }
  return null;
}

/** Fetch a candidate URL's bytes and confirm they're actually an image (not a
 *  hotlink stub or an HTML error page). Returns the buffer + MIME so the vision
 *  gate can inline it without a second fetch, or null when the URL is unusable. */
async function fetchImageBytes(
  url: string,
): Promise<{ buf: Buffer; contentType: string } | null> {
  try {
    const res = await fetch(url, { headers: { "user-agent": UA } });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!looksLikeImage(buf)) return null;
    const contentType = (res.headers.get("content-type") ?? "image/jpeg").split(";")[0];
    return { buf, contentType };
  } catch {
    return null;
  }
}

/**
 * Turn a shop product name into an image-search query.
 *
 * This matters more than anything downstream, because ranking can only choose
 * among what the query returns. Measured on Monkey Shoulder: searching the raw
 * shop name returned a pool whose BEST candidate scored 0.205, while a cleaned
 * query returned one topping 0.78 — the same ranking code, four times the
 * photograph, purely from asking a better question.
 *
 * Two things poison the raw name:
 *
 *   the Cyrillic category prefix ("Уиски Monkey Shoulder") steers the engine to
 *     Balkan retailer listings — small, heavily compressed catalogue thumbnails —
 *     instead of the brand's own product photography.
 *
 *   volume and ABV ("700 ml 40%", "1.5л. 11%") match price-list and menu pages
 *     for the same reason, and identify nothing a photo search needs.
 *
 * Cyrillic is only dropped when Latin text survives it, so a genuinely Bulgarian
 * product (Каменица, Пещерска) keeps its name and stays findable.
 */
/**
 * Spirit-aware noun for the query. A category word ("whisky bottle" not just
 * "bottle") narrows the pool and, crucially, keeps an ambiguous Cyrillic name
 * like „4 РОЗИ" (literally "4 roses") off flower shops even before the brand is
 * resolved. Wine and beer are kept exactly as before (pinned by the tests).
 */
function categoryNoun(category?: string | null): string {
  const c = category?.toLowerCase() ?? "";
  if (c.includes("вино") || c.includes("wine")) return "wine bottle";
  if (c.includes("бира") || c.includes("beer")) return "beer bottle";
  if (c.includes("уиски") || c.includes("бърбън") || c.includes("whisk") || c.includes("bourbon"))
    return "whisky bottle";
  if (c.includes("водка") || c.includes("vodka")) return "vodka bottle";
  if (c.includes("джин") || c.includes("gin")) return "gin bottle";
  if (c.includes("ром") || c.includes("rum")) return "rum bottle";
  if (c.includes("коняк") || c.includes("cognac")) return "cognac bottle";
  if (c.includes("бренди") || c.includes("brandy")) return "brandy bottle";
  if (c.includes("ликьор") || c.includes("liqueur")) return "liqueur bottle";
  return "bottle";
}

/** The searchable core of a name: ABV and volume stripped. */
function cleanNameForSearch(productName: string): string {
  return (
    productName
      .replace(/\d+(?:[.,]\d+)?\s*%/g, " ") // ABV
      // Supplier-sheet "volume/ABV" pair: "0.7/56.4", "1/40", "1Л/40". Left in,
      // it reaches the query, and its "40" reads as a 40-year age. One leading
      // digit only, so "12/15/18" (ages in a set name) is not touched.
      .replace(/(?<![\d.,])\d(?:[.,]\d{1,3})?\s*(?:l|л)?\.?\s*\/\s*\d{2}(?:[.,]\d)?(?!\d)/giu, " ")
      // Volume. NOT `\b` after the unit: JS word boundaries are ASCII-only, so
      // `\b` silently never matches after "мл" and every Cyrillic volume survived.
      // A Unicode-aware "not followed by a letter" lookahead is the fix.
      .replace(/\d+(?:[.,]\d+)?\s*(?:ml|мл|cl|сл|l|л)\.?(?!\p{L})/giu, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/**
 * The Latin brand/name core when the listing already carries a real one, else
 * null. A lone stray Latin token (a "DOC" or a "BIO") is not a name, so it must
 * carry real weight. Null means the name is Cyrillic-only and a raw search would
 * go out in Cyrillic — the caller resolves the real brand instead.
 */
function usableLatinBase(cleaned: string): string | null {
  const words = cleaned.split(" ").filter(Boolean);
  const latin = words.filter((w) => /[A-Za-z]/.test(w));
  // Numeric tokens are part of the NAME — "Chivas Regal 18", "Laphroaig 10",
  // "Old No. 7". Dropping them (the old Latin-only filter did) searched for
  // "Chivas Regal years" and shipped a Chivas 12 photo for the 18. Volume and
  // ABV are already gone (cleanNameForSearch), so what is left is an age, an
  // edition or a vintage. Leftovers like "/40" (from "1Л/40") still drop.
  const isNameNumber = (w: string) => /^[#№]?\d+[A-Za-z]*\.?$/.test(w);
  const latinOnly = latin.join(" ").replace(/[-–]/g, " ").trim();
  const nameWords = latin.length + words.filter(isNameNumber).length;
  const useLatin = latinOnly.length >= 4 && latin.length >= 1 && nameWords >= Math.min(2, words.length);
  if (!useLatin) return null;
  const kept = words.filter((w) => /[A-Za-z]/.test(w) || isNameNumber(w));
  return kept.join(" ").replace(/[-–]/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Gift sets, boxes and bundles ("Комплект уиски Four Roses 700ml + 2 чаши",
 * "подаръчна кутия", "gift box", "2 x …"). These are sold AS the set, so the
 * right photo is the set: searching the bare bottle either ships a photo that is
 * not what the customer gets, or finds nothing, because the single-bottle gate
 * rejects every box shot.
 */
export function detectGiftSet(productName: string): { isSet: boolean; withGlasses: boolean } {
  const n = productName.toLowerCase();
  if (/bag[\s-]*in[\s-]*box/.test(n)) return { isSet: false, withGlasses: false }; // box wine, one product
  const withGlasses = /чаш|\bglass(?:es)?\b/u.test(n);
  const isSet =
    withGlasses ||
    /комплект|подаръч|кутия|опаковка|\bgift\b|giftbox|\bbox\b|\bset\b|\bpack\b/u.test(n) ||
    /(?:^|[\s(])\d+\s*[xх×](?=\s|\d)/u.test(n) || // "2 x 700ml", "2х700" (not "1738 XO")
    /\s\+\s*\S/u.test(n); // "… 700ml + 2 чаши"
  return { isSet, withGlasses };
}

/** The product's own name with the set wording removed: the "+ 2 чаши" tail,
 *  a leading "2 x", and the box/set words — so what is left is the drink. */
function giftSetCore(productName: string): string {
  return productName
    .replace(/\s\+.*$/u, " ") // everything after "+" is the extras
    .replace(/(?:^|\s)\d+\s*[xх×](?=\s|\d)/giu, " ")
    .replace(
      /(?<!\p{L})(?:комплект\p{L}*|подаръч\p{L}*|кутия|кутии|опаковка|чаш\p{L}*|gift|giftbox|box|set|pack|glass(?:es)?|with)(?!\p{L})/giu,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
}

export function sourceSearchQuery(productName: string, category?: string | null): string {
  const set = detectGiftSet(productName);
  if (set.isSet) {
    const cleaned = cleanNameForSearch(giftSetCore(productName));
    const base = usableLatinBase(cleaned) ?? cleaned;
    // The spirit word ("whisky") keeps "Four Roses" off flower shops; the
    // category on a set row is often "Комплекти", so read it off the name too.
    let noun = categoryNoun(category);
    if (noun === "bottle") noun = categoryNoun(productName);
    const spirit = noun === "bottle" ? "" : ` ${noun.replace(/ bottle$/, "")}`;
    return `${base}${spirit} gift set box${set.withGlasses ? " glasses" : ""}`.replace(/\s+/g, " ").trim();
  }
  const cleaned = cleanNameForSearch(productName);
  const base = usableLatinBase(cleaned) ?? cleaned;
  return `${base} ${categoryNoun(category)} white background`;
}

/**
 * Age statements a product name carries: "18 years", "12 YO", "10 г.", or a bare
 * "Chivas Regal 18". Volume and ABV are stripped first, so a bare 1-2 digit
 * number left in a spirit's name is its age (or an edition number, which the
 * URL guard below treats the same way — "7" is not "12" either). Only 3..60.
 */
export function productAgeStatements(productName: string): Set<number> {
  const own = detectGiftSet(productName).isSet ? giftSetCore(productName) : productName;
  const cleaned = cleanNameForSearch(own);
  const ages = new Set<number>();
  for (const m of cleaned.matchAll(/(?<![\d.,])(\d{1,2})(?![\d.,%])/g)) {
    const n = Number(m[1]);
    if (n >= 3 && n <= 60) ages.add(n);
  }
  return ages;
}

const AGE_WORDS = new Set(["year", "years", "yr", "yrs", "yo", "y", "jahre", "ans", "anni", "anos"]);

/** Age statements EXPLICITLY named in a URL path: "12-year-old", "12yo",
 *  "12-years", "12yr", "aged-12". A bare number in a path is too ambiguous
 *  (sizes, ids, batch numbers) to count. */
function urlAgeStatements(candidateUrl: string): Set<number> {
  let path = candidateUrl;
  try {
    path = decodeURIComponent(new URL(candidateUrl).pathname);
  } catch {
    /* not a URL — scan the whole string */
  }
  const toks = urlTokens(path);
  const ages = new Set<number>();
  const add = (s: string) => {
    const n = Number(s);
    if (n >= 3 && n <= 60) ages.add(n);
  };
  toks.forEach((t, i) => {
    const glued = t.match(/^(\d{1,2})(years?|yrs?|yo|y)$/);
    if (glued) return add(glued[1]);
    if (/^\d{1,2}$/.test(t)) {
      if (AGE_WORDS.has(toks[i + 1] ?? "")) add(t);
      else if (toks[i - 1] === "aged") add(t);
    }
  });
  return ages;
}

/**
 * True when a candidate's URL names an age statement the product does not have:
 * a "chivas-regal-12-year-old-1l.jpg" for Chivas Regal 18. Same spirit as
 * namesDifferentExpression — a near-miss bottle passes the vision gate and ships
 * the wrong product. Only fires when the PRODUCT carries an age: for a no-age
 * name the URL's "12" may simply be what the label says (Black Label is a 12).
 */
export function namesDifferentAge(productName: string, candidateUrl: string): boolean {
  const wanted = productAgeStatements(productName);
  if (!wanted.size) return false;
  for (const a of urlAgeStatements(candidateUrl)) if (!wanted.has(a)) return true;
  return false;
}

/**
 * Years (1950..2039) a piece of text names: a release year or vintage
 * ("Special Release 2023", "ЕД.2022", "sr-2019"). Things that only LOOK like a
 * year are removed first: upload/date folders ("/uploads/2024/03/"), ISO dates,
 * and pixel sizes ("700x2000", "2000px", "w_2000").
 */
export function yearsNamedIn(text: string): Set<number> {
  const s = text
    .replace(/\/(?:19|20)\d{2}\/\d{1,2}(?=\/)/g, "/")
    .replace(/(?:19|20)\d{2}-\d{2}-\d{2}/g, " ")
    .replace(/\d+\s?[x×]\s?\d+/g, " ")
    .replace(/\d+px/gi, " ")
    .replace(/\b[wh][_=]\d+/gi, " ");
  const years = new Set<number>();
  for (const m of s.matchAll(/(?<!\d)(19[5-9]\d|20[0-3]\d)(?!\d)/g)) years.add(Number(m[1]));
  return years;
}

/** The release year(s) / vintage a product name carries ("Lagavulin 12 Special
 *  Release 2023" -> 2023). Empty for a name without one. */
export function productReleaseYears(productName: string): Set<number> {
  return yearsNamedIn(productName);
}

/**
 * True when a candidate names only a DIFFERENT release year than the product: a
 * "…special-release-2022.jpg" for the Special Release 2023. Each year's limited
 * release has completely different bottle and tube art, so this is the same
 * near-miss problem as namesDifferentAge, and the age check cannot see it ("12"
 * matches "12"). Only fires when the product carries a year; a candidate that
 * also names the product's own year is kept (a stray second year is more often
 * a page date than a different bottle).
 */
export function namesDifferentYear(productName: string, candidate: string): boolean {
  const wanted = productReleaseYears(productName);
  if (!wanted.size) return false;
  let text = candidate;
  try {
    const path = new URL(candidate).pathname; // the host and query say nothing about the bottle
    try {
      text = decodeURIComponent(path);
    } catch {
      text = path;
    }
  } catch {
    /* not a URL — scan the whole string */
  }
  const named = yearsNamedIn(text);
  if (!named.size) return false;
  for (const y of named) if (wanted.has(y)) return false;
  return true;
}

/**
 * True when a candidate names a different expression, age or release year than
 * the product, judged on its URL AND on the search result's own text (caption +
 * page link). Many hosts serve images under random file names, so the URL alone
 * often carries nothing, while the result title says "Special Release 2022".
 * The URL and the text are judged separately, so a year in one cannot excuse a
 * different year in the other.
 */
export function namesDifferentProduct(productName: string, candidateUrl: string, resultText = ""): boolean {
  // Hosts and query strings in the result text say nothing about the bottle
  // ("sherry-trifle.com", "?id=2019").
  const text = resultText.replace(/https?:\/\/[^/\s]+/gi, " ").replace(/\?\S*/g, " ").trim();
  return [candidateUrl, ...(text ? [text] : [])].some(
    (s) =>
      namesDifferentExpression(productName, s) ||
      namesDifferentAge(productName, s) ||
      namesDifferentYear(productName, s),
  );
}

/**
 * True when a candidate's URL names a product EXPRESSION that the product being
 * searched for does not have — "smokey-monkey-bottle.png" for plain Monkey
 * Shoulder, "…-vsop.jpg" for a VS cognac.
 *
 * A near-miss variant is the worst possible result: it looks right at a glance,
 * passes the vision gate (whose prompt accepts "the actual product, OR a close
 * bottle/can/box"), and ships the wrong bottle to a customer. Ranking made this
 * MORE likely rather than less, because brands shoot their special editions just
 * as well as their core range — Smokey Monkey scored 0.75 in the real pool and
 * lost to the correct bottle only by luck.
 *
 * Why filenames: retailers and brand CDNs name the file after the product, so
 * the expression is usually right there in the path. It costs nothing to read,
 * it is deterministic, and it can be unit-tested — unlike another round of
 * prompt-tweaking on the vision gate, where two attempts today each fixed one
 * product and silently broke another.
 *
 * DELIBERATELY CONSERVATIVE. The list holds only words that are hard to say by
 * accident about a drink. Colour words are excluded even though "Black Label" is
 * a real expression, because "red"/"white"/"rose" are how wine is described and
 * the false rejections would be constant. A missed variant is no worse than
 * today (the vision gate remains the guard); a false rejection costs the product
 * its only photo. When in doubt, leave the word out.
 */
const EXPRESSION_TOKENS = new Set([
  "smokey", "smoky", "smoked",
  "reserve", "reserva",
  "vsop", "xo",
  "zero", "alcoholfree", "nonalcoholic", "dealcoholised",
  "sherry", "peated",
]);

/**
 * Hosts whose images are never usable, whatever they show.
 *
 * Stock agencies serve WATERMARKED comps at these URLs — that is the business
 * model, the full picture is behind a licence. They rank well because they
 * photograph bottles on clean white and title them accurately, so the vision
 * gate approves them: it is asked "is this the right product?", and it is.
 * Bombay Sapphire chose an Alamy comp whose bottom fifth is a black watermark
 * bar, which the studio compositor then refused (two of four corners not light)
 * and fell through to a PAID ai render. Rejecting the host is cheaper than
 * detecting the watermark, and it is the licensing answer as well as the visual
 * one: we have no right to these.
 *
 * The 3D-model marketplaces are here for a different reason — their "images"
 * are render previews of a model listing, often not even a photograph.
 */
const UNUSABLE_HOSTS = [
  "alamy.com", "alamy.de", "shutterstock.com", "dreamstime.com",
  "istockphoto.com", "gettyimages.com", "123rf.com", "depositphotos.com",
  "stock.adobe.com", "vectorstock.com", "canstockphoto.com",
  "cgtrader.com", "turbosquid.com", "sketchfab.com",
  // Our OWN shop — its product images are already stamped with the DrinkBring
  // badge, so re-composing one bakes a SECOND badge onto the slide. Our images on
  // the shared CloudCart CDN are blocked by store path in isUnusableSource; other
  // CloudCart shops on that CDN are competitors whose photos we want.
  "drinkbring.com",
  // Adobe-Stock CDN — same watermarked-comp problem as stock.adobe.com, and the
  // "bottle" is often a generic stand-in, not the real product.
  "ftcdn.net",
  // Community clip-art PNG farms: user-uploaded cutouts, usually low-res, often
  // with a faint checkerboard/grey frame baked in, and no usage licence.
  "kindpng.com", "nicepng.com", "pngwing.com", "pngegg.com", "pngitem.com",
  "seekpng.com", "favpng.com", "cleanpng.com", "pngkey.com", "pngfind.com",
];

export function isUnusableSource(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (UNUSABLE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return true;
  return isOwnCloudCartImage(url);
}

/** DrinkBring's store id on CloudCart; its CDN serves every store under /<id>/. */
const OWN_CLOUDCART_STORE_ID = process.env.CLOUDCART_STORE_ID ?? "15618";

/** True for DrinkBring's own images on the shared CloudCart CDN. */
export function isOwnCloudCartImage(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (host !== "cdncloudcart.com" && !host.endsWith(".cdncloudcart.com")) return false;
    return u.pathname.split("/")[1] === OWN_CLOUDCART_STORE_ID;
  } catch {
    return false;
  }
}

/** Split a URL (or name) into lowercase alphanumeric tokens. Hyphens, dots and
 *  underscores are word separators in a filename — and so is a camelCase hump:
 *  CDNs serve "MonkeyShoulder-SmokeyMonkey-700ml.jpg", where the expression is
 *  welded to the range name and a plain punctuation split hides it inside
 *  "smokeymonkey". */
function urlTokens(s: string): string[] {
  return s
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function namesDifferentExpression(productName: string, candidateUrl: string): boolean {
  const wanted = new Set(urlTokens(productName));
  // Only the path and filename — a token in the HOST ("sherry-trifle.com") says
  // nothing about which bottle the picture shows.
  let path = candidateUrl;
  try {
    path = new URL(candidateUrl).pathname;
  } catch {
    /* not a URL — scan the whole string */
  }
  return urlTokens(path).some((t) => EXPRESSION_TOKENS.has(t) && !wanted.has(t));
}

/**
 * How much usable photograph a candidate actually carries, 0..1.
 *
 * The relevance gate only ever asks "is this the right product?", never "is this
 * any good?", so the search returned whichever approved candidate came back
 * first. For Monkey Shoulder that was a soft, hazy listing snap — while a clean
 * studio shot with four times the detail sat two results below it.
 *
 * Two measurable things separate them, and both have bitten us:
 *
 *   resolution — the studio slide renders the bottle about 1000px tall. Below
 *     that we UPSCALE, which softens every edge and reads as haze over the glass.
 *     Above it we downscale, which is always sharp, and there is nothing further
 *     to win — hence a clamp rather than a preference for ever-bigger files.
 *
 *   bytes per pixel — a file can claim a large size and carry almost no detail.
 *     The Bing proxy does exactly this: asked for 1254px it upscales its own
 *     small cached copy and answers 200 with 0.057 B/px, against 0.61 for a real
 *     original. Two of the fixture's 1500x1500 candidates carry under 0.05 B/px;
 *     ranking on nominal dimensions alone would put that mush on top.
 *
 * Caveat worth knowing: bytes-per-pixel mildly favours PNG over JPEG, since PNG
 * is lossless. That is tolerable here because the score only ever ranks
 * candidates for ONE product against each other, never across products — and a
 * PNG cutout is genuinely a good source for us, since it arrives pre-isolated.
 *
 * Deliberately NOT scoring "prettiness" (contrast, saturation, sharpness). Those
 * compare meaningfully only between shots of the same product, and measured on
 * the real case they pointed the wrong way: the shop's own photo is both less
 * saturated and brighter than the one we were calling murky.
 *
 * Pinned by scripts/_photo-score.test.mts against real measured candidates.
 */
export function photoScore(bytes: number, w: number, h: number): number {
  if (!(w > 0) || !(h > 0) || !(bytes > 0)) return 0;
  const RENDER_PX = 1000; // the bottle's rendered height on the studio slide
  const DETAIL_FULL = 0.6; // B/px of a genuine, untouched original
  const resolution = Math.min(1, Math.min(w, h) / RENDER_PX);
  const detail = Math.min(1, bytes / (w * h) / DETAIL_FULL);
  return resolution * detail;
}

/**
 * Relevance gate for an auto-found source photo. Image search happily returns
 * anime posters, LEGO minifigures, memes and random artwork for an obscure
 * product name, and the generator faithfully renders whatever source it is handed
 * (garbage in, garbage out — that is how a wine bottle came out wearing anime
 * art). Before a candidate is used we ask a cheap vision model (gpt-4o-mini,
 * falling back to Claude, see vision-check.ts) whether it is actually a photo
 * of a single drink product. Returns:
 *   verdict true  — a real product photo, safe to use
 *   verdict false — clearly NOT the product (illustration, toy, group shot, person…)
 *   verdict null  — undecidable (no provider keyed, or every provider errored);
 *                   `failures` says which provider failed and how.
 * A one-word answer and a small/low-detail image keep this ~$0.001 per check.
 */
async function isProductPhoto(
  buf: Buffer,
  contentType: string,
  productName: string,
  category?: string | null,
): Promise<{ verdict: boolean | null; failures: VisionFailure[] }> {
  if (!visionCheckConfigured()) return { verdict: null, failures: [] };
  const cat = category?.toLowerCase() ?? "";
  const kind =
    cat.includes("вино") || cat.includes("wine")
      ? "wine bottle"
      : cat.includes("бира") || cat.includes("beer")
        ? "beer bottle or can"
        : "bottle or can";
  const prompt = detectGiftSet(productName).isSet
    ? giftSetGatePrompt(productName, kind)
    : `Candidate e-commerce product photo for the alcoholic drink "${productName}". ` +
      `Answer "yes" ONLY if the image shows a SINGLE bare ${kind} standing alone as the clear subject, ` +
      `on a plain white or transparent background, with nothing else significant in frame. ` +
      `Answer "no" if it instead shows: a gift box, carton, tin, tube or presentation case (even with a bottle beside it); ` +
      `two or more bottles; the bottle together with glasses, a cocktail, fruit or other props; ` +
      `an illustration, drawing, anime/cartoon or other artwork; a poster, print or label sheet; ` +
      `a toy/LEGO/figurine; a grid or group of many items; a person or face as the subject; ` +
      `a meme or screenshot; or anything that is not one clean single-bottle product shot. ` +
      `If the label or packaging clearly shows a different edition or release year than the product name, answer "no". ` +
      `Reply with ONLY "yes" or "no".`;
  const r = await askVisionYesNo({ prompt, buf, contentType, label: "source search: photo check" });
  return { verdict: r.verdict, failures: r.failures };
}

/** Gate prompt for a gift set / boxed product: the box or bottle-plus-glasses
 *  set IS the product here, so it is accepted; everything that is not a real
 *  retail photo of it is still rejected. */
function giftSetGatePrompt(productName: string, kind: string): string {
  return (
    `Candidate e-commerce product photo for the alcoholic drink GIFT SET "${productName}". ` +
    `Answer "yes" if the image is a real product photograph of this set as sold: the ${kind} in or next to its gift box / ` +
    `presentation case / tin, or the bottle together with its branded glasses, or the gift box alone, ` +
    `on a plain, clean or studio background. ` +
    `Answer "no" if it shows: an illustration, drawing, 3D render mock-up, anime/cartoon or other artwork; ` +
    `a poster, print or label sheet; a toy/LEGO/figurine; a person or face as the subject; ` +
    `a meme or screenshot; a stock photo with a watermark; a shelf or grid of many unrelated products; ` +
    `or a different brand's product. Reply with ONLY "yes" or "no".`
  );
}

/** Why a source search came back empty: one code per thing the operator (or
 *  whoever owns the env) can actually act on. */
export type SourceSearchFailure =
  | "search_blocked_no_serpapi" // free engines blocked/throttled, no paid fallback configured
  | "serpapi_error" // SerpAPI configured but failed (out of credits, bad key, ...)
  | "no_results" // every engine answered, none had anything
  | "unfetchable" // results existed but none could be downloaded
  | "gate_rejected" // photos found, the photo check rejected all of them
  | "gate_unavailable"; // a photo-check key is set, but no provider ever answered

export type SourceSearchResult = {
  url: string | null;
  query: string;
  reason?: SourceSearchFailure;
  /** Plain-Bulgarian explanation for the operator, set whenever url is null. */
  message?: string;
  engines: EngineOutcome[];
};

/**
 * True when all four corner REGIONS of an RGBA image are background (near-white
 * or transparent). Stricter than the studio compositor's guard, which samples a
 * single pixel per corner and accepts 3 of 4: a competitor shop's logo or badge
 * sits a little INSIDE the corner, so single pixels miss it, and one stamped
 * corner out of four still passes 3-of-4. Used only for competitor-shop photos,
 * which are exactly the ones likely to carry another shop's mark; a failure
 * just moves on to the next candidate.
 */
export function cornerRegionsClean(data: Uint8ClampedArray | Uint8Array, w: number, h: number): boolean {
  const bw = Math.max(4, Math.round(w * 0.14));
  const bh = Math.max(4, Math.round(h * 0.14));
  const step = Math.max(1, Math.floor(Math.min(bw, bh) / 24));
  const origins: Array<[number, number]> = [[0, 0], [w - bw, 0], [0, h - bh], [w - bw, h - bh]];
  for (const [ox, oy] of origins) {
    let total = 0;
    let dirty = 0;
    for (let y = oy; y < oy + bh; y += step) {
      for (let x = ox; x < ox + bw; x += step) {
        const i = (y * w + x) * 4;
        total += 1;
        const bg = data[i + 3] < 16 || (data[i] >= 224 && data[i + 1] >= 224 && data[i + 2] >= 224);
        if (!bg) dirty += 1;
      }
    }
    if (total === 0 || dirty / total > 0.02) return false;
  }
  return true;
}

async function cornersClean(buf: Buffer): Promise<boolean> {
  try {
    const img = await loadImage(buf);
    const c = createCanvas(img.width, img.height);
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return cornerRegionsClean(ctx.getImageData(0, 0, img.width, img.height).data, img.width, img.height);
  } catch {
    return false;
  }
}

/** Turn a failure into the sentence the operator sees in the dashboard. */
export function sourceFailureMessage(
  reason: SourceSearchFailure,
  serp?: EngineOutcome,
  competitor?: EngineOutcome,
  /** For gate_unavailable: which photo-check provider failed and how. */
  gateFailures?: VisionFailure[],
): string {
  return `${baseFailureMessage(reason, serp, gateFailures)}${competitorNote(competitor)}`;
}

/** One short sentence on whether competitor-shop photos were tried. */
function competitorNote(c?: EngineOutcome): string {
  if (!c) return "";
  if (c.status === "ok" && c.candidates.length)
    return ` Пробвах и ${c.candidates.length} снимки от конкурентите, но никоя не става.`;
  if (c.status === "ok") return " При конкурентите също няма снимка на този продукт.";
  return " Снимките от конкурентите не бяха достъпни.";
}

function baseFailureMessage(
  reason: SourceSearchFailure,
  serp?: EngineOutcome,
  gateFailures?: VisionFailure[],
): string {
  const fix = "Постави линк към снимка или качи своя.";
  const serpWhy = (): string => {
    const st = serp?.httpStatus;
    const d = serp?.detail ?? "";
    if (st === 401 || /invalid api key/i.test(d)) return "ключът за SerpAPI не е валиден";
    if (st === 429 || /run out|out of searches|limit/i.test(d)) return "свършиха кредитите в SerpAPI";
    return `SerpAPI върна грешка${st ? ` ${st}` : ""}`;
  };
  switch (reason) {
    case "search_blocked_no_serpapi":
      return `Не намерих снимка: търсачките ни блокират в момента, а платеното търсене (SerpAPI) не е настроено. ${fix}`;
    case "serpapi_error":
      return `Не намерих снимка: безплатните търсачки ни блокират, а ${serpWhy()}. ${fix}`;
    case "no_results":
      return "Не намерих снимка: търсачките не върнаха нищо за това име. Пробвай с по-точно име, постави линк към снимка или качи своя.";
    case "unfetchable":
      return `Намерих снимки, но сайтовете не дават да се свалят. ${fix}`;
    case "gate_rejected":
      return `Намерих снимки, но никоя не е точно този продукт. ${fix}`;
    case "gate_unavailable": {
      const why = gateFailures?.length ? describeVisionFailures(gateFailures) : "";
      return why
        ? `Проверката на снимките не отговаря: ${why}. ${fix}`
        : `Проверката на снимките (OpenAI / Claude) не отговаря, вероятно ключовете или кредитите. ${fix}`;
    }
  }
}

/**
 * Find a usable white-background product photo URL for a product. Biases the
 * query toward "bottle white background" for a clean studio shot, then walks the
 * candidates from each engine in cost order — free DuckDuckGo (home IP only) ->
 * free Bing (datacenter/Vercel) -> paid SerpAPI (only if keyed) — returning the
 * FIRST candidate the vision gate confirms is an actual drink product (see
 * isProductPhoto). This is what stops anime/LEGO/meme results from being rendered
 * as "the product".
 *
 * If the gate positively verified nothing: when it never ran (neither
 * OPENAI_API_KEY nor ANTHROPIC_API_KEY set) we fall open to the first fetchable
 * candidate (preserving the old behaviour); when it DID run and rejected everything it saw, we return null so
 * the caller reports "no good source, paste one" instead of shipping a wrong
 * photo. Capped at a handful of vision checks per engine to bound cost + latency.
 */
export async function findProductSourceImage(
  productName: string,
  category?: string | null,
): Promise<string | null> {
  return (await findProductSourceImageDetailed(productName, category)).url;
}

/** findProductSourceImage plus WHY it found nothing (see SourceSearchFailure),
 *  so the dashboard can tell the operator what to do instead of a bare "not found". */
export async function findProductSourceImageDetailed(
  productName: string,
  category?: string | null,
  opts: {
    /** A FREE first source tried before any web search (the catalog passes
     *  competitor-shop photos, see competitor-photos.ts). Same guards apply. */
    firstSource?: () => Promise<EngineOutcome>;
  } = {},
): Promise<SourceSearchResult> {
  const name = productName.trim();
  const query = sourceSearchQuery(name, category);
  const engines: EngineOutcome[] = [];
  if (!name) return { url: null, query, engines, reason: "no_results", message: "Липсва име на продукт." };

  // Vision checks per engine — bounds cost (~$0.001 each). Overridable because a
  // brand that ships in a box (Dalmore, Singleton, Flor de Cana 20…) puts several
  // high-res box shots at the top of the ranking; with the strict single-bottle
  // gate those all get rejected, and a small budget is exhausted before the gate
  // ever reaches the bare-bottle shot sitting lower down.
  const PER_ENGINE = Number(process.env.CATALOG_SOURCE_GATE_BUDGET ?? "6");
  // Downloads are free, so cast wider than the gate budget and let the ranking
  // decide which of them is worth a paid check.
  const FETCH_PER_ENGINE = 20;
  let firstFetchable: string | null = null;
  let gateRejected = false;
  let gateSilent = false; // a CONFIGURED gate returned no verdict at least once
  let gateFailures: VisionFailure[] = []; // why, from the latest silent check
  let anyFetched = false;

  const runs: Array<[EngineOutcome["engine"], (q: string) => Promise<EngineOutcome>]> = [
    ...(opts.firstSource ? [["competitor", () => opts.firstSource!()] as [EngineOutcome["engine"], (q: string) => Promise<EngineOutcome>]] : []),
    ["ddg", ddgProductCandidates],
    ["bing", bingCandidates],
    ["serpapi", serpApiCandidates],
  ];
  for (const [engineName, engine] of runs) {
    let outcome: EngineOutcome;
    try {
      outcome = await engine(query);
    } catch (e) {
      outcome = { engine: engineName, status: "blocked", candidates: [], detail: (e as Error).message };
    }
    engines.push(outcome);
    const candidates = outcome.candidates;
    // Fetch first, gate second. Downloading a candidate is free and takes
    // milliseconds; a gate call costs money and a second or two. So pull the
    // shortlist, rank it on measurable detail (photoScore), and spend the gate
    // budget best-first. Taking whichever candidate merely came back FIRST is how
    // a soft, hazy listing snap beat a clean studio shot with four times the
    // detail sitting two results below it — the gate approved the snap, because
    // it IS the right product. Ordering is the whole fix; the gate is unchanged.
    const ranked: Array<{ url: string; buf: Buffer; contentType: string; score: number }> = [];
    for (const url of candidates.slice(0, FETCH_PER_ENGINE)) {
      // Drop obvious wrong-expression hits before they can be ranked or gated.
      // Free, and it removes exactly the candidates that ranking would otherwise
      // promote — brands photograph their special editions beautifully.
      // Same for a different AGE (a Chivas 12 photo for the Chivas 18) and a
      // different RELEASE YEAR (the 2022 Special Release for the 2023), read
      // from the URL and from the result's caption / page link.
      if (namesDifferentProduct(name, url, outcome.texts?.[url])) continue;
      // Watermarked-by-design hosts, dropped before they can be ranked, gated,
      // or become `firstFetchable` — which is the no-gate fallback, so letting
      // one through here would put a stock comp on a slide on any box without a
      // photo-check key (OPENAI_API_KEY / ANTHROPIC_API_KEY).
      if (isUnusableSource(url)) continue;
      const img = await fetchImageBytes(url);
      if (!img) continue;
      anyFetched = true;
      // Another shop's photo may carry its logo/badge in a corner; skip it and
      // try the next one rather than shipping their mark (or ending the search).
      if (outcome.engine === "competitor" && !(await cornersClean(img.buf))) continue;
      if (!firstFetchable) firstFetchable = url;
      let score = 0;
      try {
        const decoded = await loadImage(img.buf);
        score = photoScore(img.buf.length, decoded.width, decoded.height);
      } catch {
        // Undecodable by canvas but possibly fine downstream — keep it, last.
      }
      ranked.push({ url, ...img, score });
    }
    ranked.sort((a, b) => b.score - a.score);

    // "Why did this product get a bad photo?" is otherwise unanswerable after the
    // fact — the losing candidates are gone. CATALOG_SOURCE_DEBUG=1 prints the
    // shortlist with its scores so a poor pick can be traced to a poor pool
    // (nothing good was offered) rather than a poor ranking (something good was
    // offered and lost).
    if (process.env.CATALOG_SOURCE_DEBUG) {
      console.log(
        `source candidates for "${name}" (${outcome.engine}, ${outcome.status}${outcome.detail ? `: ${outcome.detail}` : ""}):`,
      );
      for (const c of ranked) {
        console.log(`  ${c.score.toFixed(3)}  ${(c.buf.length / 1024).toFixed(0)}kB  ${c.url.slice(0, 110)}`);
      }
    }

    let checks = 0;
    for (const cand of ranked) {
      if (checks >= PER_ENGINE) break;
      checks += 1;
      const { verdict, failures } = await isProductPhoto(cand.buf, cand.contentType, name, category);
      if (verdict === true) return { url: cand.url, query, engines }; // confirmed real product photo
      if (verdict === false) {
        gateRejected = true;
        continue;
      }
      // verdict === null → gate unavailable; keep looking, may fall open below.
      if (visionCheckConfigured()) {
        gateSilent = true;
        if (failures.length) gateFailures = failures;
      }
    }
  }
  // Nothing was positively verified. Fall open to the first real image ONLY when
  // there is no gate at all (neither OpenAI nor Claude keyed). A CONFIGURED gate that verified
  // nothing must never fall open — whether it rejected every candidate, or
  // errored on every call (a revoked key answers 401, so every verdict is null).
  // Falling open there silently degrades the search to "first thing the web
  // returned", which is how an aerial photo of a château shipped as the bottle.
  if (!visionCheckConfigured() && firstFetchable) return { url: firstFetchable, query, engines };

  const serp = engines.find((e) => e.engine === "serpapi");
  const anyCandidates = engines.some((e) => e.candidates.length > 0);
  const freeBlocked = engines.some((e) => (e.engine === "ddg" || e.engine === "bing") && e.status === "blocked");
  let reason: SourceSearchFailure;
  if (gateRejected) reason = "gate_rejected";
  else if (gateSilent) reason = "gate_unavailable";
  else if (anyCandidates && !anyFetched) reason = "unfetchable";
  else if (serp?.status === "error") reason = "serpapi_error";
  else if (serp?.status === "skipped" && freeBlocked) reason = "search_blocked_no_serpapi";
  else reason = "no_results";

  // Loud enough for ops to see WHY a product got no auto-source, per engine.
  console.warn(
    `source search: no photo for "${name}" (query "${query}"): ${reason}; engines: ` +
      engines
        .map((e) => `${e.engine}=${e.status}/${e.candidates.length}${e.detail ? ` (${e.detail})` : ""}`)
        .join("; "),
  );
  const competitor = engines.find((e) => e.engine === "competitor");
  return { url: null, query, engines, reason, message: sourceFailureMessage(reason, serp, competitor, gateFailures) };
}

// Words that appear in logo-search captions but carry no brand meaning, so they
// shouldn't count against a candidate when we measure "extra" words in a title.
const LOGO_STOPWORDS = new Set([
  "logo", "logos", "png", "transparent", "vector", "svg", "brand", "branding",
  "official", "white", "black", "hd", "clipart", "image", "images", "icon",
  "symbol", "emblem", "download", "free", "the", "and", "of", "with", "no",
  "company", "wordmark", "label",
]);

function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

// Collapse a trailing plural 's' so "daniels" matches the brand token "daniel"
// (and "apartments" → "apartment"). Short tokens are left alone ("gin", "rum").
function stem(w: string): string {
  return w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w;
}

// Same-name businesses that pollute liquor logo searches — a "Jack Daniel
// Apartments" diamond logo is not the whiskey. A caption containing one of these
// is almost certainly the wrong entity, so reject it outright.
const UNRELATED_WORDS = new Set([
  "apartment", "hotel", "motel", "restaurant", "realty", "realtor",
  "property", "salon", "spa", "barbershop", "cafe", "bakery", "clinic",
]);

function brandTokenSet(brand: string): Set<string> {
  return new Set(tokenize(brand).map(stem).filter((w) => w.length >= 2));
}

const isSvgUrl = (u: string): boolean => /\.svg(\?|$)/i.test(u);

/** Cheap magic-byte sniff: real image vs. a hotlink stub / redirect page.
 *  Many logo hosts (logotypes101, pluspng) return a ~167-byte placeholder to
 *  hotlinkers, so a length floor catches those even when the bytes look textual. */
function looksLikeImage(buf: Buffer): boolean {
  if (buf.length < 2048) return false;
  const b = buf;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return true; // PNG
  if (b[0] === 0xff && b[1] === 0xd8) return true; // JPEG
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return true; // GIF
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return true; // RIFF/WEBP
  return b.subarray(0, 256).toString("utf8").trimStart().startsWith("<"); // SVG/XML
}

/** True if the URL actually serves a real image (not a hotlink stub). */
async function urlYieldsImage(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { headers: { "user-agent": UA } });
    if (!res.ok) return false;
    return looksLikeImage(Buffer.from(await res.arrayBuffer()));
  } catch {
    return false;
  }
}

/**
 * Score a candidate against the brand. Lower is better; null = reject.
 * We want the PLAIN brand mark, not a sub-line/variant (prefer "Jack Daniel's
 * logo" over "Jack Daniel's Tennessee Fire logo") and definitely not a same-name
 * business. The unrelated-business check scans the title AND the image URL/source
 * (filenames like "jack-daniels-apartments-logo.png" carry a clean title but the
 * wrong image). The extra-word score is taken from the title only — filenames are
 * too noisy to score, just to veto on.
 */
function logoScore(r: DdgImage, brandTokens: Set<string>): number | null {
  const title = r.title ?? "";
  const titleWords = tokenize(title).map(stem);
  const hayWords = tokenize(`${title} ${r.image ?? ""} ${r.source ?? ""}`).map(stem);
  if (hayWords.some((w) => UNRELATED_WORDS.has(w))) return null; // wrong business
  const brandHere = title
    ? titleWords.some((w) => brandTokens.has(w))
    : hayWords.some((w) => brandTokens.has(w));
  if (!brandHere) return null; // not this brand
  if (!title) return 3; // matched only via URL — keep, but never prefer over a captioned hit
  let extra = 0;
  for (const w of titleWords) {
    if (brandTokens.has(w) || LOGO_STOPWORDS.has(w)) continue;
    if (/^\d+$/.test(w)) continue; // bare numbers (years, volumes) aren't variants
    extra += 1;
  }
  return extra;
}

/** Paid SerpAPI logo fallback for the brand slide — same gating as serpApiImage
 *  (no SERPAPI_API_KEY = no-op), used when DuckDuckGo can't reach a logo (Vercel). */
async function serpApiLogo(brand: string): Promise<string | null> {
  if (!brand) return null;
  const url = await serpApiImage(`${brand} logo png transparent`);
  if (!url) return null;
  return (await urlYieldsImage(url)) ? url : null;
}

/**
 * DuckDuckGo brand-logo search with brand-aware scoring (works from a home IP).
 * Picks the plainest brand mark: rejects edition variants (Tennessee Fire) and
 * same-name businesses (JD Apartments) via caption + URL scanning, rejects tall
 * portraits (bottle shots, not wordmarks), prefers vector SVGs then larger
 * rasters, and validates over the wire. Returns null on any failure (including
 * the datacenter block, where getVqd yields nothing) so the caller falls through.
 */
async function ddgLogo(b: string): Promise<string | null> {
  const query = `${b} logo png transparent`;
  try {
    const vqd = await getVqd(query);
    if (!vqd) return null;
    const url = `https://duckduckgo.com/i.js?l=us-en&o=json&q=${encodeURIComponent(query)}&vqd=${vqd}&f=,,,&p=1`;
    const res = await fetch(url, {
      headers: { "user-agent": UA, referer: "https://duckduckgo.com/" },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { results?: DdgImage[] };
    const results = json.results ?? [];

    // Acceptable = PNG/SVG, 200+px both axes, not a stretched banner, and NOT a
    // tall portrait (a portrait image is a bottle/product shot, not a wordmark).
    const acceptable = results.filter((r) => {
      if (!r.image) return false;
      const w = r.width ?? 0;
      const h = r.height ?? 0;
      if (w < 200 || h < 200) return false;
      if (Math.max(w, h) / Math.min(w, h) > 3) return false; // stretched banner
      if (h > w * 1.35) return false; // portrait → bottle photo, not a logo
      return /\.png(\?|$)/i.test(r.image) || /\.svg(\?|$)/i.test(r.image);
    });

    // Rank: fewest extra (non-brand, non-filler) caption words wins so the plain
    // brand logo beats edition variants; then prefer SVG (true vector logo); then
    // larger area.
    const brandTokens = brandTokenSet(b);
    const ranked = acceptable
      .map((r) => ({ r, score: logoScore(r, brandTokens) }))
      .filter((x): x is { r: DdgImage; score: number } => x.score !== null)
      .sort((a, c) => {
        if (a.score !== c.score) return a.score - c.score;
        const av = isSvgUrl(a.r.image), cv = isSvgUrl(c.r.image);
        if (av !== cv) return av ? -1 : 1;
        return (c.r.width ?? 0) * (c.r.height ?? 0) - (a.r.width ?? 0) * (a.r.height ?? 0);
      });

    // Validate over the wire; first candidate whose original OR proxied thumbnail
    // actually serves an image wins. Cap at the top few to bound latency.
    for (const { r } of ranked.slice(0, 6)) {
      if (await urlYieldsImage(r.image)) return r.image;
      if (r.thumbnail && (await urlYieldsImage(r.thumbnail))) return r.thumbnail;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Find a brand logo URL for the (cosmetic) brand slide. Order mirrors the
 * product search: free DuckDuckGo (home IP) -> free Bing (datacenter/Vercel) ->
 * paid SerpAPI (only if keyed). Returns null when nothing usable is found, and
 * the caller skips the slide. Crucially this chains PAST DuckDuckGo when it is
 * blocked, instead of bailing out, so the brand slide works on Vercel too.
 */
export async function findLogoImage(brand: string): Promise<string | null> {
  const b = brand.trim();
  if (!b) return null;
  return (await ddgLogo(b)) ?? (await bingLogo(b)) ?? (await serpApiLogo(b));
}
