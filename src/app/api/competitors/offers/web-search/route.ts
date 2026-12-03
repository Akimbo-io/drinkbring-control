/**
 * GET /api/competitors/offers/web-search?q=Macallan%2012, broader price lookup.
 *
 * When the instant tracked-shop search comes up short, this scrapes the open web:
 * a BG-biased web search for the bottle, then fetches the top result pages and
 * extracts a price from each (JSON-LD / Open Graph / heuristic). Results are shown
 * as UNVERIFIED leads in a separate "Още от уеб" section, never a quoted fact. Our
 * own 8 tracked shops are excluded (the instant search already covers them). Fails
 * soft: a dead page is skipped; a dead search engine returns a friendly error.
 */
import { NextResponse } from "next/server";
import pLimit from "p-limit";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { aliasFor } from "@/lib/scrape/brand-aliases.mjs";
import { webSearch, fetchPage } from "@/lib/web-search.mjs";
import { serviceKey } from "@/lib/service-keys";
import { extractOffer } from "@/lib/price-extract.mjs";
import { normTokens, stem, distinctiveTokens } from "@/lib/competitor-tokens.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Our own 8 tracked competitor shops (the instant search covers these) plus our
 *  own storefront, excluded so the web section shows only genuinely-new shops. */
const TRACKED_DOMAINS = [
  "drinkstrade.bg", "partydrinks.bg", "avanti-bg.com", "sid-shop.com",
  "didico.bg", "whiskeybrands.bg", "whiskystore.bg", "nokovandson.com",
  "drinkbring.com",
];
const MAX_PAGES = 10; // shop pages fetched per search
const RESULT_CAP = 8; // leads returned to the client
const FETCH_TIMEOUT_MS = 5000;
const FETCH_CONCURRENCY = 6;

export type WebResult = {
  name: string;
  domain: string;
  url: string;
  priceEur: number | null;
  volumeMl: number | null;
  image: string | null;
};

type ExtractedOffer = {
  name: string;
  priceEur: number | null;
  volumeMl: number | null;
  image: string | null;
};

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function isTracked(host: string): boolean {
  return TRACKED_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}

/** Reject obviously-private / loopback / link-local hosts before we fetch an
 *  arbitrary search-result URL server-side (defense-in-depth SSRF guard). This
 *  catches naive poisoned results; it does NOT resolve DNS or follow redirect
 *  chains, so it is a cheap guard, not full SSRF protection. */
function isPublicHost(host: string): boolean {
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return false;
  if (host === "::1" || host === "[::1]") return false;
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 192 && b === 168) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a >= 224) return false;
  }
  return true;
}

/** A token's cyrillic->latin alias (or itself), for the search phrase. */
function latinize(token: string): string {
  return (aliasFor(token)?.[0] as string | undefined) ?? token;
}

/** A token plus its cyrillic->latin alias, stemmed, for relevance matching. */
function forms(token: string): string[] {
  const a = aliasFor(token)?.[0] as string | undefined;
  return (a && a !== token ? [token, a] : [token]).map((t) => stem(t) as string);
}

export async function GET(req: Request) {
  if (!(await getAuthUser())) return unauthorized();

  const q = (new URL(req.url).searchParams.get("q") ?? "").trim();
  if (q.length < 2 || q.length > 80) {
    return NextResponse.json({ ok: true, results: [], count: 0 });
  }

  const tokens = distinctiveTokens(q) as string[];
  const base = tokens.length ? tokens : (normTokens(q) as string[]);
  if (base.length === 0) {
    return NextResponse.json({ ok: true, results: [], count: 0 });
  }

  // Relevance gates on the single most-distinctive token (~ the brand); the rest
  // only boost ranking. Same philosophy as the instant search route.
  const primary = base.reduce((a, b) => (b.length > a.length ? b : a));
  const primaryForms = forms(primary);
  const boostGroups = tokens.filter((t) => t !== primary).map(forms);

  // BG-biased query; cyrillic brand tokens bridged to latin so both spellings hit.
  const phrase = `${(normTokens(q) as string[]).map(latinize).join(" ")} цена`;

  let hits: Array<{ title: string; url: string; snippet: string }>;
  try {
    hits = await webSearch(phrase, await serviceKey("serpapi"));
  } catch {
    return NextResponse.json(
      { ok: false, message: "Уеб търсенето е временно недостъпно. Опитай пак." },
      { status: 502 },
    );
  }

  const candidates = hits
    .filter((h) => {
      const host = hostOf(h.url);
      return host !== "" && !isTracked(host) && isPublicHost(host);
    })
    .slice(0, MAX_PAGES);

  const limit = pLimit(FETCH_CONCURRENCY);
  const extracted = await Promise.all(
    candidates.map((h) =>
      limit(async () => {
        try {
          const html = await fetchPage(h.url, FETCH_TIMEOUT_MS);
          if (!html) return null;
          const off = extractOffer(html, h.url) as ExtractedOffer | null;
          if (!off || off.priceEur == null) return null;
          return { ...off, url: h.url, domain: hostOf(h.url), title: h.title };
        } catch {
          return null;
        }
      }),
    ),
  );

  // Keep only pages whose product name/title carries the brand token; rank by how
  // many extra query words also match, then cheapest first.
  const ranked = extracted
    .flatMap((r) => {
      if (!r) return [];
      const hay = new Set(
        [...(normTokens(r.name) as string[]), ...(normTokens(r.title) as string[])].map(
          (t) => stem(t) as string,
        ),
      );
      if (!primaryForms.some((f) => hay.has(f))) return [];
      const boost = boostGroups.reduce(
        (n, group) => n + (group.some((f) => hay.has(f)) ? 1 : 0),
        0,
      );
      return [{ r, boost }];
    })
    .sort(
      (a, b) =>
        b.boost - a.boost ||
        (a.r.priceEur ?? Infinity) - (b.r.priceEur ?? Infinity),
    );

  // A shop repeats across search results, dedupe by domain+price; cap the output.
  const seen = new Set<string>();
  const results: WebResult[] = [];
  for (const { r } of ranked) {
    const key = `${r.domain}|${r.priceEur ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({
      name: r.name,
      domain: r.domain,
      url: r.url,
      priceEur: r.priceEur,
      volumeMl: r.volumeMl,
      image: r.image,
    });
    if (results.length >= RESULT_CAP) break;
  }

  return NextResponse.json({ ok: true, results, count: results.length });
}
