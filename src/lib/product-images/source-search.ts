/**
 * Find an ACCURATE source product photo from just the product name.
 *
 * The whole image pipeline needs a reference bottle photo, but freshly
 * sheet-uploaded products have none. This module:
 *   1. builds a precise query from the name (drops volume/percent/qty noise)
 *   2. pulls the top image candidates from Google Images via SerpAPI
 *   3. runs a Claude vision check to pick the candidate whose label actually
 *      matches the product, returning a confidence score
 *
 * Fully automatic (the operator never has to click), but the confidence score
 * lets the review panel flag a shaky match before anything reaches the website.
 *
 * Needs SERPAPI_API_KEY (search) — without it, returns null and the panel falls
 * back to a manually pasted/uploaded source image. ANTHROPIC_API_KEY (already
 * set) powers the accuracy check; if it fails we fail soft to the top result.
 */
const ANTHROPIC_VERSION = "2023-06-01";
const VISION_MODEL = "claude-sonnet-4-6";

export type SourceCandidate = {
  url: string;
  thumbnail: string;
  title: string;
  source: string;
};

export type SourceMatch = {
  url: string;
  /** 0..1 from the vision check, or null when the check was unavailable. */
  confidence: number | null;
  candidates: SourceCandidate[];
};

/** Strip volume / ABV / multipack noise so the search targets the bottle. */
export function buildSearchQuery(name: string): string {
  const cleaned = name
    .replace(/\b\d+([.,]\d+)?\s*(л|l|мл|ml|cl|кл)\b\.?/gi, " ")
    .replace(/\b\d+([.,]\d+)?\s*%/g, " ")
    .replace(/\b\d+\s*[xх]\b/gi, " ")
    .replace(/["'`«»]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return `${cleaned} bottle`.trim();
}

/** Top image candidates from SerpAPI's Google Images engine. */
export async function searchSourceCandidates(
  query: string,
  n = 6,
): Promise<SourceCandidate[]> {
  const key = process.env.SERPAPI_API_KEY;
  if (!key) return [];
  const u = new URL("https://serpapi.com/search.json");
  u.searchParams.set("engine", "google_images");
  u.searchParams.set("q", query);
  u.searchParams.set("ijn", "0");
  u.searchParams.set("api_key", key);
  try {
    const res = await fetch(u);
    if (!res.ok) return [];
    const data = (await res.json()) as {
      images_results?: Array<{
        original?: string;
        thumbnail?: string;
        title?: string;
        source?: string;
      }>;
    };
    return (data.images_results ?? [])
      .filter((r) => r.original)
      .slice(0, n)
      .map((r) => ({
        url: r.original as string,
        thumbnail: r.thumbnail ?? (r.original as string),
        title: r.title ?? "",
        source: r.source ?? "",
      }));
  } catch {
    return [];
  }
}

/**
 * Ask Claude which candidate best matches the product. Returns the chosen index
 * and a confidence, or null when the check can't run (caller uses index 0).
 */
export async function pickBestCandidate(
  productName: string,
  candidates: SourceCandidate[],
): Promise<{ index: number; confidence: number } | null> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey || candidates.length === 0) return null;

  const content: Array<Record<string, unknown>> = [
    {
      type: "text",
      text:
        `Product to match: "${productName}".\n` +
        `Below are ${candidates.length} candidate product photos, indexed from 0. ` +
        `Pick the ONE that most accurately shows EXACTLY this product — same brand, same ` +
        `bottling/edition/age, and same volume if visible on the label. Prefer a clean ` +
        `single-bottle shot. Reply with ONLY JSON: {"index": <number>, "confidence": <0..1>}. ` +
        `Use a low confidence (<0.5) if none clearly match.`,
    },
  ];
  candidates.forEach((c, i) => {
    content.push({ type: "text", text: `Candidate ${i}:` });
    content.push({ type: "image", source: { type: "url", url: c.thumbnail || c.url } });
  });

  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: VISION_MODEL,
        max_tokens: 120,
        messages: [{ role: "user", content }],
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { content?: Array<{ type: string; text?: string }> };
    const text = (data.content ?? [])
      .filter((b) => b.type === "text")
      .map((b) => b.text ?? "")
      .join("");
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    const parsed = JSON.parse(m[0]) as { index?: number; confidence?: number };
    const index = Number.isInteger(parsed.index) ? (parsed.index as number) : 0;
    const confidence = typeof parsed.confidence === "number" ? parsed.confidence : 0.5;
    if (index < 0 || index >= candidates.length) return { index: 0, confidence };
    return { index, confidence };
  } catch {
    return null;
  }
}

/** Full automatic source resolution: search → vision-pick → best URL + confidence. */
export async function findSourceImage(input: { name: string }): Promise<SourceMatch | null> {
  const candidates = await searchSourceCandidates(buildSearchQuery(input.name));
  if (candidates.length === 0) return null;
  const pick = await pickBestCandidate(input.name, candidates);
  const index = pick?.index ?? 0;
  return {
    url: candidates[index]?.url ?? candidates[0].url,
    confidence: pick?.confidence ?? null,
    candidates,
  };
}
