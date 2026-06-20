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
  width?: number;
  height?: number;
  source?: string;
};

/**
 * Find the top white-background product photo URL for a product. Biases the
 * query toward "bottle white background" so kie.ai sees a clean studio shot.
 * Returns null when search fails / nothing is found — the caller should treat
 * "no source image" as a non-fatal skip, not an error.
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
    const good = results.find(
      (r) => r.image && (r.width ?? 0) >= 300 && (r.height ?? 0) >= 300,
    );
    return good?.image ?? results[0]?.image ?? null;
  } catch {
    return null;
  }
}

/**
 * Find a brand logo URL when Clearbit doesn't have it. Biases toward
 * transparent PNGs so the composited brand slide has a clean background.
 * Returns the highest-resolution acceptable hit (>=200×200 to avoid favicons).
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
    // Prefer PNGs at 200+px on both axes; skip favicons and stretched banners.
    const good = results.find((r) => {
      if (!r.image) return false;
      const w = r.width ?? 0;
      const h = r.height ?? 0;
      if (w < 200 || h < 200) return false;
      const ratio = Math.max(w, h) / Math.min(w, h);
      if (ratio > 3) return false; // wordmark stretched into a banner — bad fit
      return /\.png(\?|$)/i.test(r.image) || /\.svg(\?|$)/i.test(r.image);
    });
    return good?.image ?? results[0]?.image ?? null;
  } catch {
    return null;
  }
}
