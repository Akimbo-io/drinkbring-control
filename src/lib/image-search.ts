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
  width?: number;
  height?: number;
  source?: string;
};

/**
 * The Bing/DDG image proxy returns a small render by default, but it will serve
 * a much larger, genuinely sharper render of the SAME cached image for free —
 * and it never hotlink-blocks. Rebuild the proxy URL asking for a ~1254px render
 * at the source's native aspect, so downstream gets a crisp source instead of a
 * ~474px thumbnail. Non-Bing URLs (or any parse error) are returned untouched.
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
 *  URLs (proxied thumbnails preferred — source sites frequently hotlink-block the
 *  original `image` with a 403, while the Bing proxy is always fetchable) so the
 *  caller can relevance-check each and keep the first that is a real product. */
async function ddgProductCandidates(query: string): Promise<string[]> {
  try {
    const vqd = await getVqd(query);
    if (!vqd) return [];
    const url = `https://duckduckgo.com/i.js?l=us-en&o=json&q=${encodeURIComponent(query)}&vqd=${vqd}&f=,,,&p=1`;
    const res = await fetch(url, {
      headers: { "user-agent": UA, referer: "https://duckduckgo.com/" },
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { results?: DdgImage[] };
    const out: string[] = [];
    for (const r of json.results ?? []) {
      // Skip tiny thumbnails (icons, favicons) — they make mushy output.
      if ((r.width ?? 0) < 300 || (r.height ?? 0) < 300) continue;
      // Upsize the proxy to a crisp ~1254px render (free, still always fetchable).
      const u = r.thumbnail ? biggerBingThumbnail(r.thumbnail, r.width, r.height) : r.image;
      if (u && !out.includes(u)) out.push(u);
      if (out.length >= 8) break;
    }
    return out;
  } catch {
    return [];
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
    if (!res.ok) return null;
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
async function serpApiCandidates(query: string): Promise<string[]> {
  const key = process.env.SERPAPI_API_KEY;
  if (!key) return [];
  try {
    const u = new URL("https://serpapi.com/search.json");
    u.searchParams.set("engine", "google_images");
    u.searchParams.set("q", query);
    u.searchParams.set("ijn", "0");
    u.searchParams.set("api_key", key);
    const res = await fetch(u);
    if (!res.ok) return [];
    const data = (await res.json()) as {
      images_results?: Array<{
        original?: string;
        thumbnail?: string;
        original_width?: number;
        original_height?: number;
      }>;
    };
    const out: string[] = [];
    for (const r of data.images_results ?? []) {
      if ((r.original_width ?? 0) < 300 || (r.original_height ?? 0) < 300) continue;
      const u2 = r.original ?? r.thumbnail;
      if (u2 && !out.includes(u2)) out.push(u2);
      if (out.length >= 8) break;
    }
    return out;
  } catch {
    return [];
  }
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

type BingHit = { murl: string; turl: string };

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
      };
      if (j.murl) hits.push({ murl: j.murl, turl: j.turl ?? "" });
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
  const q = encodeURIComponent(query);
  const headers = {
    "user-agent": BING_UA,
    "accept-language": "en-US,en;q=0.9",
    accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    // Skip the consent/region interstitial that Bing shows unknown IPs and pin
    // an English market, so the datacenter gets the real result grid.
    cookie: "SRCHHPGUSR=SRCHLANG=en; _EDGE_S=mkt=en-us; SRCHD=AF=NOFORM; _EDGE_CD=m=en-us",
  };
  const endpoints = [
    `https://www.bing.com/images/async?q=${q}&first=1&count=35&mmasync=1&mkt=en-US&adlt=off`,
    `https://www.bing.com/images/search?q=${q}&form=HDRSC2&first=1&count=35&mkt=en-US`,
  ];
  for (const url of endpoints) {
    try {
      const res = await fetch(url, { headers });
      if (!res.ok) continue;
      const hits = parseBingHits(await res.text());
      if (hits.length) return hits;
    } catch {
      /* try the next endpoint */
    }
  }
  return [];
}

/** Keyless Bing product-photo candidates (works from datacenter IPs, so this is
 *  what powers auto-search on Vercel). Offers the always-fetchable upsized Bing
 *  proxy thumbnail first, then the original (often hotlink-blocked); the caller
 *  fetches + relevance-checks them in order. */
async function bingCandidates(query: string): Promise<string[]> {
  const out: string[] = [];
  for (const h of (await bingSearch(query)).slice(0, 15)) {
    if (h.turl) {
      const big = biggerBingTh(h.turl);
      if (!out.includes(big)) out.push(big);
    }
    if (h.murl && !out.includes(h.murl)) out.push(h.murl);
  }
  return out;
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
 * Relevance gate for an auto-found source photo. Image search happily returns
 * anime posters, LEGO minifigures, memes and random artwork for an obscure
 * product name, and the generator faithfully renders whatever source it is handed
 * (garbage in, garbage out — that is how a wine bottle came out wearing anime
 * art). Before a candidate is used we ask the cheap gpt-4o-mini vision model
 * whether it is actually a photo of a single drink product. Returns:
 *   true  — a real product photo, safe to use
 *   false — clearly NOT the product (illustration, toy, group shot, person…)
 *   null  — undecidable (no OPENAI_API_KEY, or the API errored) → the caller
 *           falls open to preserve availability rather than block all generation.
 * `detail: "low"` + a one-word answer keep this ~$0.001 and ~1-2s per check.
 */
async function isProductPhoto(
  buf: Buffer,
  contentType: string,
  productName: string,
  category?: string | null,
): Promise<boolean | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  const cat = category?.toLowerCase() ?? "";
  const kind =
    cat.includes("вино") || cat.includes("wine")
      ? "wine bottle"
      : cat.includes("бира") || cat.includes("beer")
        ? "beer bottle or can"
        : "bottle, can or boxed drink";
  const dataUrl = `data:${contentType};base64,${buf.toString("base64")}`;
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        max_tokens: 3,
        temperature: 0,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text:
                  `Candidate product photo for the alcoholic drink "${productName}". ` +
                  `Answer "yes" ONLY if this is a real photograph of a single ${kind} ` +
                  `(the actual product, or a close bottle/can/box), usable as an e-commerce product shot. ` +
                  `Answer "no" if it is instead an illustration, drawing, anime/manga/cartoon or other artwork, ` +
                  `a poster or print, a toy/LEGO/figurine, a grid or group of many different items, ` +
                  `a person or face as the subject, a meme, a screenshot, or anything not clearly a single drink product. ` +
                  `Reply with ONLY "yes" or "no".`,
              },
              { type: "image_url", image_url: { url: dataUrl, detail: "low" } },
            ],
          },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const ans = (data?.choices?.[0]?.message?.content ?? "").trim().toLowerCase();
    if (ans.startsWith("y")) return true;
    if (ans.startsWith("n")) return false;
    return null;
  } catch {
    return null;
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
 * If the gate positively verified nothing: when it never ran (no OPENAI_API_KEY /
 * API down) we fall open to the first fetchable candidate (preserving the old
 * behaviour); when it DID run and rejected everything it saw, we return null so
 * the caller reports "no good source, paste one" instead of shipping a wrong
 * photo. Capped at a handful of vision checks per engine to bound cost + latency.
 */
export async function findProductSourceImage(
  productName: string,
  category?: string | null,
): Promise<string | null> {
  const name = productName.trim();
  if (!name) return null;
  const cat = category?.toLowerCase() ?? "";
  const noun =
    cat.includes("вино") || cat.includes("wine")
      ? "wine bottle"
      : cat.includes("бира") || cat.includes("beer")
        ? "beer bottle"
        : "bottle";
  const query = `${name} ${noun} white background`;

  const PER_ENGINE = 6; // vision checks per engine — bounds cost (~$0.001 each)
  let firstFetchable: string | null = null;
  let gateRejected = false;

  for (const [engineName, engine] of [
    ["ddg", ddgProductCandidates],
    ["bing", bingCandidates],
    ["serp", serpApiCandidates],
  ] as const) {
    let candidates: string[] = [];
    try {
      candidates = await engine(query);
    } catch (e) {
      console.warn(`[srcsearch] ${engineName} threw: ${(e as Error).message}`);
    }
    console.warn(`[srcsearch] "${name}" ${engineName}: ${candidates.length} candidates`);
    let checks = 0;
    for (const url of candidates) {
      if (checks >= PER_ENGINE) break;
      const img = await fetchImageBytes(url);
      if (!img) {
        console.warn(`[srcsearch] ${engineName} not-fetchable: ${url}`);
        continue;
      }
      if (!firstFetchable) firstFetchable = url;
      checks += 1;
      const verdict = await isProductPhoto(img.buf, img.contentType, name, category);
      console.warn(`[srcsearch] ${engineName} verdict=${verdict} bytes=${img.buf.length} ${url}`);
      if (verdict === true) return url; // confirmed real product photo
      if (verdict === false) {
        gateRejected = true;
        continue;
      }
      // verdict === null → gate unavailable; keep looking, may fall open below.
    }
  }
  console.warn(`[srcsearch] "${name}" no positive; gateRejected=${gateRejected} fetchable=${!!firstFetchable}`);

  // Nothing was positively verified. Fall open to the first real image only when
  // the gate never got to run; if it actively rejected everything, refuse rather
  // than hand back a wrong photo.
  return gateRejected ? null : firstFetchable;
}

/** TEMP diagnostic: return the full per-candidate search trace as data so a debug
 *  route can inspect exactly what each engine returns on prod (counts, fetch
 *  results, gate verdicts, first bytes). Remove with the diagnostics. */
export async function debugSourceSearch(
  productName: string,
  category?: string | null,
): Promise<unknown> {
  const name = productName.trim();
  const cat = category?.toLowerCase() ?? "";
  const noun =
    cat.includes("вино") || cat.includes("wine")
      ? "wine bottle"
      : cat.includes("бира") || cat.includes("beer")
        ? "beer bottle"
        : "bottle";
  const query = `${name} ${noun} white background`;
  const trace: Array<Record<string, unknown>> = [];
  for (const [engineName, engine] of [
    ["ddg", ddgProductCandidates],
    ["bing", bingCandidates],
    ["serp", serpApiCandidates],
  ] as const) {
    let candidates: string[] = [];
    try {
      candidates = await engine(query);
    } catch (e) {
      trace.push({ engine: engineName, error: (e as Error).message });
      continue;
    }
    const checked: Array<Record<string, unknown>> = [];
    let checks = 0;
    for (const url of candidates) {
      if (checks >= 5) break;
      const img = await fetchImageBytes(url);
      if (!img) {
        checked.push({ url, fetchable: false });
        continue;
      }
      checks += 1;
      const verdict = await isProductPhoto(img.buf, img.contentType, name, category);
      checked.push({ url, fetchable: true, bytes: img.buf.length, ct: img.contentType, verdict });
    }
    trace.push({ engine: engineName, count: candidates.length, checked });
  }
  return { query, hasOpenAI: !!process.env.OPENAI_API_KEY, hasSerp: !!process.env.SERPAPI_API_KEY, trace };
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
