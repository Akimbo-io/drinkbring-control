/** One-off probe: exercise the REAL catalog source-image lookup for ONE product
 *  and report the full ranked shortlist the pipeline actually saw.
 *
 *  Runs src/lib/image-search#findProductSourceImage unmodified (real DDG+Bing
 *  engines, real photoScore ranking, real gpt-4o-mini relevance gate) and tees
 *  global.fetch so we can print every candidate's full URL + pixel size + file
 *  size + score — the built-in CATALOG_SOURCE_DEBUG line truncates the URL and
 *  omits pixel dimensions. Saves the confirmed winner + the brand logo to .out/.
 *
 *  Pure lookup, no render here. SerpAPI is force-disabled so the run is free;
 *  the only paid call is the ~$0.001 vision gate, which is the thing under test. */
import fs from "node:fs";
import { loadImage } from "@napi-rs/canvas";

// --- load .env (CRLF-safe, matches scripts/_cache-source.mts) ---
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
process.env.CATALOG_SOURCE_DEBUG = "1";
delete process.env.SERPAPI_API_KEY; // keep it free: DDG + Bing only, no paid search

const NAME = "Джин Bombay Sapphire GIn 700ml. 40%"; // exact shop title (product.name)
const CAT = "Джин";
const BRAND = "Bombay Sapphire";

// --- tee global.fetch: record image responses (url -> bytes) without disturbing them ---
type Rec = { url: string; bytes: number; buf: Buffer; ct: string };
let recording: Map<string, Rec> | null = null;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: unknown, init?: unknown) => {
  const res = await (realFetch as typeof fetch)(input as never, init as never);
  try {
    if (recording) {
      const url =
        typeof input === "string"
          ? input
          : ((input as { url?: string })?.url ?? String(input));
      const ct = (res.headers.get("content-type") ?? "").split(";")[0];
      if (/^image\//i.test(ct) || /\.(png|jpe?g|webp|gif|svg)(\?|$)/i.test(url)) {
        const buf = Buffer.from(await res.clone().arrayBuffer());
        if (!recording.has(url)) recording.set(url, { url, bytes: buf.length, buf, ct });
      }
    }
  } catch {
    /* never let the tee break the real call */
  }
  return res;
}) as typeof fetch;

const { findProductSourceImage, findLogoImage, photoScore } = await import(
  "../src/lib/image-search"
);

async function measure(recs: Rec[], winnerUrl: string | null) {
  const rows: Array<{ url: string; w: number; h: number; kb: number; score: number; win: boolean }> = [];
  for (const r of recs) {
    let w = 0;
    let h = 0;
    let score = 0;
    try {
      const im = await loadImage(r.buf);
      w = im.width;
      h = im.height;
      score = photoScore(r.bytes, w, h);
    } catch {
      /* undecodable by canvas — leave dims 0 */
    }
    rows.push({ url: r.url, w, h, kb: r.bytes / 1024, score, win: r.url === winnerUrl });
  }
  rows.sort((a, b) => b.score - a.score);
  return rows;
}

// ---------- PRODUCT SOURCE ----------
console.log(`\n=== PRODUCT SOURCE ===\nname : ${NAME}\ncat  : ${CAT}`);
recording = new Map();
const winner = await findProductSourceImage(NAME, CAT);
const prodRecs = [...recording.values()];
recording = null;

console.log(`\nwinner (gate-confirmed): ${winner ?? "NULL — nothing passed the vision gate"}`);
const prodRows = await measure(prodRecs, winner);
console.log(`\nranked pool actually fetched (${prodRows.length} candidates):`);
for (const r of prodRows) {
  console.log(
    `${r.win ? "★" : " "} score=${r.score.toFixed(3)}  ${String(r.w).padStart(4)}x${String(r.h).padEnd(4)}px  ${r.kb.toFixed(0).padStart(4)}kB  ${r.url}`,
  );
}

const chosen = winner
  ? prodRecs.find((r) => r.url === winner)
  : prodRecs.find((r) => r.url === prodRows[0]?.url);
if (chosen) {
  const ext = chosen.ct.includes("png") ? "png" : chosen.ct.includes("webp") ? "webp" : "jpg";
  const out = `.out/bombay-source.${ext}`;
  fs.writeFileSync(out, chosen.buf);
  console.log(`\nsaved ${winner ? "winner" : "TOP-RANKED (gate returned null)"} -> ${out}`);
}

// ---------- BRAND LOGO ----------
console.log(`\n=== BRAND LOGO ===\nbrand: ${BRAND}`);
recording = new Map();
const logoUrl = await findLogoImage(BRAND);
const logoRecs = [...recording.values()];
recording = null;
console.log(`logo url: ${logoUrl ?? "NULL"}`);
if (logoUrl) {
  const lr = logoRecs.find((r) => r.url === logoUrl) ?? logoRecs[0];
  if (lr) {
    let w = 0;
    let h = 0;
    try {
      const im = await loadImage(lr.buf);
      w = im.width;
      h = im.height;
    } catch {
      /* svg or undecodable */
    }
    const ext = lr.ct.includes("svg") || /\.svg(\?|$)/i.test(lr.url) ? "svg" : "png";
    fs.writeFileSync(`.out/bombay-logo.${ext}`, lr.buf);
    console.log(`saved logo -> .out/bombay-logo.${ext}  ${w}x${h}px ${(lr.bytes / 1024).toFixed(0)}kB`);
  }
}
console.log("\ndone.");
