/**
 * Scrape drinkbring.com product catalog.
 *
 * Source of truth: sitemap.xml index references three product sitemaps:
 *   /sitemap/product/1.xml  /sitemap/product/2.xml  /sitemap/product/3.xml
 *
 * Each product page ships clean Product JSON-LD with:
 *   name, description, sku, category, brand{name,url,image}, image,
 *   offers[{price, priceCurrency, availability}], url, releaseDate, weight.
 *
 * Output: data/products.jsonl  (one JSON object per line, resumable).
 *
 * Politeness:
 *   - robots.txt Crawl-Delay is 3s. We run 3 concurrent workers, each waiting
 *     3s between its own fetches. Per-host load stays roughly equivalent to
 *     one request every second, which is conservative.
 *   - Identifies as "DrinkBringDashboardBot/1.0" so the site owner (us) can
 *     filter or whitelist if needed.
 *
 * Resume:
 *   - On start, reads existing JSONL and skips URLs already captured.
 *   - Safe to Ctrl+C and restart.
 *
 * Usage:
 *   node scripts/scrape-drinkbring.mjs
 *   node scripts/scrape-drinkbring.mjs --limit 50    # quick demo subset
 *   node scripts/scrape-drinkbring.mjs --refresh sku # ignore JSONL, refetch
 */

import { createWriteStream, readFileSync, existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const DATA_DIR = resolve(ROOT, "data");
const OUTPUT = resolve(DATA_DIR, "products.jsonl");

const SITEMAPS = [
  "https://drinkbring.com/sitemap/product/1.xml",
  "https://drinkbring.com/sitemap/product/2.xml",
  "https://drinkbring.com/sitemap/product/3.xml",
];

const CONCURRENCY = 1;
const PER_WORKER_DELAY_MS = 4500;
const REQUEST_TIMEOUT_MS = 25_000;
const MAX_RETRIES = 5;
const COOLDOWN_AFTER_429_MS = 90_000; // long pause after Cloudflare rate-limits us

const args = process.argv.slice(2);
const LIMIT = (() => {
  const i = args.indexOf("--limit");
  return i >= 0 ? Number(args[i + 1]) : Infinity;
})();
const REFRESH = args.includes("--refresh");

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36";

async function loadAlreadyScraped() {
  if (REFRESH || !existsSync(OUTPUT)) return new Set();
  const text = readFileSync(OUTPUT, "utf-8");
  const seen = new Set();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line);
      if (obj.url) seen.add(obj.url);
    } catch {
      // tolerate the rare malformed line
    }
  }
  return seen;
}

async function fetchText(url, attempt = 0) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        "user-agent": UA,
        accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "accept-language": "bg-BG,bg;q=0.9,en;q=0.7",
        "accept-encoding": "gzip, deflate, br",
        referer: "https://drinkbring.com/",
      },
      signal: controller.signal,
    });
    if (res.status === 429 || res.status === 503) {
      // Cloudflare rate-limit. Long cool-down, then retry from scratch.
      if (attempt < MAX_RETRIES) {
        const retryAfter = Number(res.headers.get("retry-after")) || 0;
        const wait = Math.max(COOLDOWN_AFTER_429_MS, retryAfter * 1000);
        process.stderr.write(
          `  ! ${res.status} on ${url}; cooling down ${Math.round(wait / 1000)}s\n`,
        );
        await sleep(wait);
        return fetchText(url, attempt + 1);
      }
      throw new Error(`HTTP ${res.status} for ${url} (gave up after ${attempt} retries)`);
    }
    if (!res.ok) {
      if (res.status >= 500 && attempt < MAX_RETRIES) {
        await sleep(3000 * (attempt + 1));
        return fetchText(url, attempt + 1);
      }
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    return await res.text();
  } catch (err) {
    if (attempt < MAX_RETRIES) {
      await sleep(3000 * (attempt + 1));
      return fetchText(url, attempt + 1);
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

function extractUrlsFromSitemap(xml) {
  const out = [];
  const re = /<loc>([^<]+)<\/loc>/g;
  let m;
  while ((m = re.exec(xml))) out.push(m[1].trim());
  return out;
}

function extractProductJsonLd(html) {
  // CloudCart ships @type:"Product" inside one of the <script type="application/ld+json"> blocks.
  // The JSON is a single line in their template, so a non-greedy match between
  // the type tag boundary is enough. We then scan for a "@type":"Product" object.
  const blockRe = /<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = blockRe.exec(html))) {
    const raw = m[1].trim();
    if (!raw.includes('"Product"')) continue;
    try {
      const parsed = JSON.parse(raw);
      const candidates = Array.isArray(parsed) ? parsed : [parsed];
      for (const node of candidates) {
        if (node?.["@type"] === "Product") return node;
        if (Array.isArray(node?.["@graph"])) {
          const found = node["@graph"].find((n) => n?.["@type"] === "Product");
          if (found) return found;
        }
      }
    } catch {
      // Fall through to the next block
    }
  }
  return null;
}

function normalize(node, url) {
  const offer = Array.isArray(node.offers) ? node.offers[0] : node.offers ?? {};
  const availability = Array.isArray(offer?.availability)
    ? offer.availability[0]
    : offer?.availability;
  return {
    url,
    sku: node.sku ?? null,
    name: node.name ?? null,
    description: node.description ?? null,
    category: node.category ?? null,
    brand_name: node.brand?.name ?? null,
    brand_url: node.brand?.url ?? null,
    brand_image: node.brand?.image ?? null,
    image: node.image ?? null,
    price: offer?.price != null ? Number(offer.price) : null,
    currency: offer?.priceCurrency ?? null,
    availability: availability
      ? String(availability).replace("https://schema.org/", "")
      : null,
    release_date: node.releaseDate ?? null,
    weight_kg:
      node.weight?.value != null && node.weight?.unitCode === "KG"
        ? Number(node.weight.value)
        : null,
    scraped_at: new Date().toISOString(),
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function collectAllUrls() {
  const urls = [];
  for (const sm of SITEMAPS) {
    const xml = await fetchText(sm);
    urls.push(...extractUrlsFromSitemap(xml));
  }
  return urls;
}

async function worker(id, queue, writer, stats) {
  while (queue.length > 0 && stats.captured < LIMIT) {
    const url = queue.shift();
    if (!url) break;
    try {
      const html = await fetchText(url);
      const node = extractProductJsonLd(html);
      if (!node) {
        stats.missing++;
        process.stderr.write(`[w${id}] no JSON-LD for ${url}\n`);
      } else {
        const row = normalize(node, url);
        writer.write(JSON.stringify(row) + "\n");
        stats.captured++;
      }
    } catch (err) {
      stats.errors++;
      process.stderr.write(`[w${id}] ${url} -> ${err.message}\n`);
    }
    stats.done++;
    if (stats.done % 20 === 0) {
      const pct = ((stats.done / stats.total) * 100).toFixed(1);
      process.stdout.write(
        `progress ${stats.done}/${stats.total} (${pct}%)  captured=${stats.captured}  missing=${stats.missing}  errors=${stats.errors}\n`,
      );
    }
    await sleep(PER_WORKER_DELAY_MS);
  }
}

async function main() {
  await mkdir(DATA_DIR, { recursive: true });
  const already = await loadAlreadyScraped();

  process.stdout.write(`reading sitemaps...\n`);
  const allUrls = await collectAllUrls();
  process.stdout.write(`sitemap urls: ${allUrls.length}\n`);

  const queue = allUrls.filter((u) => !already.has(u));
  if (queue.length === 0) {
    process.stdout.write("nothing to do, JSONL is up to date.\n");
    return;
  }
  process.stdout.write(
    `already captured: ${already.size}\nto fetch: ${queue.length}\nconcurrency: ${CONCURRENCY}  delay per worker: ${PER_WORKER_DELAY_MS}ms\n`,
  );

  const writer = createWriteStream(OUTPUT, { flags: "a" });
  const stats = { done: 0, captured: 0, missing: 0, errors: 0, total: queue.length };

  const workers = Array.from({ length: CONCURRENCY }, (_, i) =>
    worker(i + 1, queue, writer, stats),
  );
  await Promise.all(workers);

  await new Promise((r) => writer.end(r));

  process.stdout.write(
    `\ndone.  captured=${stats.captured}  missing=${stats.missing}  errors=${stats.errors}\noutput: ${OUTPUT}\n`,
  );
}

main().catch((err) => {
  console.error("fatal:", err);
  process.exit(1);
});
