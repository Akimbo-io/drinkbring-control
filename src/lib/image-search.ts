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
 *  IPs so it returns null on Vercel). Returns a fetchable photo URL or null. */
async function ddgProductImage(query: string): Promise<string | null> {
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
    // Prefer reasonably-sized hits; tiny thumbnails (icons, favicons) make
    // kie.ai produce mushy output. Anything under ~300px is a thumbnail.
    const good =
      results.find((r) => r.image && (r.width ?? 0) >= 300 && (r.height ?? 0) >= 300) ??
      results[0];
    // Use the DDG/Bing-PROXIED thumbnail, not the original `image`: source sites
    // (whiskybase, retailer CDNs) frequently hotlink-block the original with a
    // 403, while the proxy is always fetchable. We upsize the proxy to a crisp
    // ~1254px render (free, still always fetchable) so both the code clean-studio
    // and kie's scene get a sharp source instead of a soft 474px thumbnail.
    const base = good?.thumbnail ?? good?.image ?? null;
    if (!base) return null;
    return good?.thumbnail ? biggerBingThumbnail(good.thumbnail, good.width, good.height) : base;
  } catch {
    return null;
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

/**
 * Find the top white-background product photo URL for a product. Biases the
 * query toward "bottle white background" so we get a clean studio shot. Tries
 * the free DuckDuckGo search first; falls back to paid SerpAPI when DDG is
 * unavailable (datacenter IPs on Vercel) AND a key is configured. Returns null
 * when both come up empty — the caller treats "no source" as a non-fatal skip.
 */
export async function findProductSourceImage(
  productName: string,
  category?: string | null,
): Promise<string | null> {
  const name = productName.trim();
  if (!name) return null;
  const cat = category?.toLowerCase() ?? "";
  const noun = cat.includes("вино") || cat.includes("wine")
    ? "wine bottle"
    : cat.includes("бира") || cat.includes("beer")
      ? "beer bottle"
      : "bottle";
  const query = `${name} ${noun} white background`;
  return (await ddgProductImage(query)) ?? (await serpApiImage(query));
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
 * Find a brand logo URL when Clearbit doesn't have it. Returns a URL that is
 * actually fetchable and is the plainest available brand mark:
 *  - rejects edition variants (Tennessee Fire) and same-name businesses (JD
 *    Apartments) via caption + URL scanning,
 *  - rejects tall portraits (those are bottle shots, not wordmarks),
 *  - prefers vector SVGs, then larger rasters,
 *  - validates each candidate over the wire and falls through to the Bing-proxied
 *    thumbnail when the original is hotlink-blocked (logotypes101/pluspng serve a
 *    167-byte stub to hotlinkers — same trap as product source photos).
 * Returns null when nothing usable is found — the caller skips the brand slide.
 */
export async function findLogoImage(brand: string): Promise<string | null> {
  const b = brand.trim();
  if (!b) return null;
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
    return await serpApiLogo(b); // DDG had no usable logo — try the paid fallback
  } catch {
    return await serpApiLogo(brand.trim()); // DDG blocked entirely (e.g. on Vercel)
  }
}
